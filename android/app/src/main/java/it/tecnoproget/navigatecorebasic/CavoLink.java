package it.tecnoproget.navigatecorebasic;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbDeviceConnection;
import android.hardware.usb.UsbManager;
import android.os.Build;
import android.util.Log;

import com.hoho.android.usbserial.driver.CdcAcmSerialDriver;
import com.hoho.android.usbserial.driver.Cp21xxSerialDriver;
import com.hoho.android.usbserial.driver.ProbeTable;
import com.hoho.android.usbserial.driver.UsbSerialDriver;
import com.hoho.android.usbserial.driver.UsbSerialPort;
import com.hoho.android.usbserial.driver.UsbSerialProber;
import com.hoho.android.usbserial.util.SerialInputOutputManager;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

/**
 * Collegamento al nodo col cavo USB (Heltec V3 e V2 con il chip CP2102, T-Deck e Heltec V4 con l'USB
 * dell'ESP32-S3). Le richieste sono le stesse della WiFi e il nodo risponde con le stesse API
 * (nav_cavo.h nei firmware):
 *   app -> nodo  \x01NAQ id METODO percorso lunghezza\n corpo
 *   nodo -> app  \x01NAV id codice tipo\n, poi \x01NAD id n\n + n byte (anche piu' volte), \x01NAE id\n
 * Tutto il resto che arriva dal cavo sono le scritte di controllo del firmware e si scarta.
 * Una richiesta alla volta: il nodo le serve una dopo l'altra comunque.
 */
class CavoLink {
    static final String ACTION_PERMISSION = "it.tecnoproget.navigatecorebasic.USB_PERMISSION";
    private static final String TAG = "CavoLink";
    private static final int BAUD = 115200;     // la seriale della Heltec (per il T-Deck non conta)
    private static final long IDLE_TIMEOUT_MS = 2500;   // senza byte dal nodo per tanto, la richiesta e' persa
    private static final long REST_MS = 10000;   // cavo muto: per un po' si usa la WiFi, se c'e'

    static class Reply {
        int status;
        String contentType = "application/json";
        byte[] body = new byte[0];
    }

    private final Context ctx;
    private final UsbManager usb;
    private volatile UsbSerialPort port;
    private UsbDeviceConnection conn;
    private int nextId = 1;
    private long lastProbe = 0;
    private int askedDevice = -1;
    // I byte del nodo arrivano da un filo che legge di continuo. Prima si leggeva con un tempo massimo
    // breve (200 ms): la libreria avverte che cosi' Android perde i byte arrivati a meta' lettura, e a
    // 115200 baud una risposta di /api/state dura piu' di 200 ms.
    private final LinkedBlockingQueue<byte[]> rx = new LinkedBlockingQueue<>();
    private SerialInputOutputManager reader;
    private volatile boolean broken = false;    // cavo staccato: se ne accorge il filo che legge
    private long restUntil = 0;
    private volatile String state = "none";     // per Impostazioni: none, unknown, permission, open, ok, silent, error
    private volatile String detail = "";
    private final ByteArrayOutputStream pending = new ByteArrayOutputStream();

    CavoLink(Context ctx) {
        this.ctx = ctx;
        this.usb = (UsbManager) ctx.getSystemService(Context.USB_SERVICE);
    }

    private static UsbSerialProber prober() {
        ProbeTable t = UsbSerialProber.getDefaultProbeTable();
        t.addProduct(0x303A, 0x1001, CdcAcmSerialDriver.class);   // ESP32-S3, USB integrato (T-Deck, Heltec V4)
        t.addProduct(0x10C4, 0xEA60, Cp21xxSerialDriver.class);   // CP2102 (Heltec V3 e V2)
        return new UsbSerialProber(t);
    }

    // Senza attendere la richiesta in corso (qui non si usa il blocco)
    boolean connected() { return port != null && !broken; }
    String state() { return state; }
    String detail() { return detail; }

    /** Apre il cavo se c'e' un nodo attaccato. Leggero: si puo' chiamare a ogni richiesta.
     *  `wifi`: c'e' anche la WiFi, quindi un cavo che non risponde si lascia riposare. */
    synchronized boolean ensureOpen(boolean wifi) {
        if (port != null && broken) { close(); state = "none"; }
        long now = System.currentTimeMillis();
        if (port != null) return !(wifi && now < restUntil);
        if (now - lastProbe < 2000) return false;
        lastProbe = now;
        List<UsbSerialDriver> drivers = prober().findAllDrivers(usb);
        if (drivers.isEmpty()) {
            askedDevice = -1;
            state = "none";
            detail = "";
            for (UsbDevice u : usb.getDeviceList().values()) {   // attaccato qualcosa che non e' un nodo
                state = "unknown";
                detail = String.format("%04X:%04X", u.getVendorId(), u.getProductId());
            }
            return false;
        }
        UsbSerialDriver d = drivers.get(0);
        UsbDevice dev = d.getDevice();
        detail = String.format("%04X:%04X", dev.getVendorId(), dev.getProductId());
        if (!usb.hasPermission(dev)) {
            state = "permission";
            // Il permesso si chiede una volta per ogni attacco del cavo
            if (askedDevice != dev.getDeviceId()) {
                askedDevice = dev.getDeviceId();
                Intent i = new Intent(ACTION_PERMISSION).setPackage(ctx.getPackageName());
                int flags = Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0;
                usb.requestPermission(dev, PendingIntent.getBroadcast(ctx, 0, i, flags));
            }
            return false;
        }
        try {
            conn = usb.openDevice(dev);
            if (conn == null) { state = "error"; return false; }
            UsbSerialPort p = d.getPorts().get(0);
            p.open(conn);
            p.setParameters(BAUD, 8, UsbSerialPort.STOPBITS_1, UsbSerialPort.PARITY_NONE);
            // DTR e RTS spenti: sulla Heltec sono collegati al reset dell'ESP32, sul T-Deck certe
            // combinazioni lo mettono in modalita' programmazione
            try { p.setDTR(false); p.setRTS(false); } catch (Exception ignored) { }
            broken = false;
            restUntil = 0;
            rx.clear();
            pending.reset();
            SerialInputOutputManager m = new SerialInputOutputManager(p, new SerialInputOutputManager.Listener() {
                @Override public void onNewData(byte[] data) { if (port == p) rx.add(data); }
                @Override public void onRunError(Exception e) { if (port == p) broken = true; }
            });
            port = p;
            reader = m;
            m.start();
            state = "open";
            Log.i(TAG, "nodo collegato col cavo: " + d.getClass().getSimpleName());
            return true;
        } catch (Exception e) {
            Log.w(TAG, "cavo: apertura non riuscita", e);
            close();
            state = "error";
            detail = String.valueOf(e.getMessage());
            return false;
        }
    }

    synchronized void close() {
        if (reader != null) { reader.setListener(null); reader.stop(); reader = null; }
        try { if (port != null) port.close(); } catch (Exception ignored) { }
        try { if (conn != null) conn.close(); } catch (Exception ignored) { }
        port = null;
        conn = null;
    }

    /** Una richiesta al nodo dal cavo. Eccezione se il cavo non risponde (allora si prova la WiFi). */
    synchronized Reply request(String method, String path, byte[] body, boolean wifi) throws Exception {
        if (port == null) throw new IllegalStateException("cavo non collegato");
        // Le richieste in coda dietro a una andata persa non aspettano tutte: vanno sulla WiFi
        if (wifi && System.currentTimeMillis() < restUntil) throw new IllegalStateException("cavo a riposo");
        int id = nextId++;
        byte[] b = body != null ? body : new byte[0];
        byte[] head = ("\u0001NAQ " + id + " " + method + " " + path.replace(" ", "%20") + " " + b.length + "\n")
            .getBytes(StandardCharsets.UTF_8);
        try {
            // Scarta quello che e' rimasto dalle richieste precedenti (scritte di controllo)
            rx.clear();
            pending.reset();
            byte[] all = new byte[head.length + b.length];
            System.arraycopy(head, 0, all, 0, head.length);
            System.arraycopy(b, 0, all, head.length, b.length);
            port.write(all, 2000);
            Reply r = readReply(id);
            restUntil = 0;
            state = "ok";
            return r;
        } catch (java.util.concurrent.TimeoutException e) {
            restUntil = System.currentTimeMillis() + REST_MS;
            state = "silent";
            throw e;
        } catch (java.io.IOException e) {
            close();   // cavo staccato
            state = "none";
            throw e;
        }
    }

    private Reply readReply(int id) throws Exception {
        Reply r = null;
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        long last = System.currentTimeMillis();
        String idText = Integer.toString(id);
        while (true) {
            // Cerca un pezzo completo in quello che e' arrivato
            byte[] buf = pending.toByteArray();
            int start = indexOf(buf, (byte) 1, 0);
            if (start >= 0) {
                int nl = indexOf(buf, (byte) '\n', start);
                if (nl > 0) {
                    String line = new String(buf, start + 1, nl - start - 1, StandardCharsets.UTF_8);
                    String[] f = line.split(" ", 4);
                    int consumed = nl + 1;
                    boolean mine = f.length >= 2 && f[1].equals(idText);
                    if (f[0].equals("NAD") && f.length >= 3) {
                        int n = Integer.parseInt(f[2].trim());
                        if (buf.length - consumed < n) { if (!readMore()) checkIdle(last); else last = System.currentTimeMillis(); continue; }
                        if (mine) out.write(buf, consumed, n);
                        consumed += n;
                    } else if (mine && f[0].equals("NAV") && f.length >= 3) {
                        r = new Reply();
                        r.status = Integer.parseInt(f[2].trim());
                        if (f.length >= 4 && !f[3].isEmpty()) r.contentType = f[3];
                    } else if (mine && f[0].equals("NAE")) {
                        keep(buf, consumed);
                        if (r == null) throw new IllegalStateException("risposta vuota");
                        r.body = out.toByteArray();
                        return r;
                    }
                    keep(buf, consumed);
                    continue;
                }
                keep(buf, start);   // inizio di un pezzo: aspetta il resto della riga
            } else {
                pending.reset();    // solo scritte di controllo
            }
            if (readMore()) last = System.currentTimeMillis();
            else checkIdle(last);
        }
    }

    private void checkIdle(long last) throws Exception {
        if (System.currentTimeMillis() - last > IDLE_TIMEOUT_MS) throw new java.util.concurrent.TimeoutException("il nodo non risponde dal cavo");
    }

    private boolean readMore() throws Exception {
        byte[] d = rx.poll(200, TimeUnit.MILLISECONDS);
        if (d == null) {
            if (broken) throw new java.io.IOException("cavo staccato");
            return false;
        }
        do { pending.write(d, 0, d.length); } while ((d = rx.poll()) != null);
        return true;
    }

    private void keep(byte[] buf, int from) {
        pending.reset();
        if (from < buf.length) pending.write(buf, from, buf.length - from);
    }

    private static int indexOf(byte[] a, byte v, int from) {
        for (int i = from; i < a.length; i++) if (a[i] == v) return i;
        return -1;
    }
}
