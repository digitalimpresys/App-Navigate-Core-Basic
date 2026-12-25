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

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;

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
    private static final long IDLE_TIMEOUT_MS = 4000;   // senza byte dal nodo per tanto, la richiesta e' persa

    static class Reply {
        int status;
        String contentType = "application/json";
        byte[] body = new byte[0];
    }

    private final Context ctx;
    private final UsbManager usb;
    private UsbSerialPort port;
    private UsbDeviceConnection conn;
    private int nextId = 1;
    private long lastProbe = 0;
    private int askedDevice = -1;
    private final byte[] rx = new byte[16384];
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

    synchronized boolean connected() { return port != null; }

    /** Apre il cavo se c'e' un nodo attaccato. Leggero: si puo' chiamare a ogni richiesta. */
    synchronized boolean ensureOpen() {
        if (port != null) return true;
        long now = System.currentTimeMillis();
        if (now - lastProbe < 2000) return false;
        lastProbe = now;
        List<UsbSerialDriver> drivers = prober().findAllDrivers(usb);
        if (drivers.isEmpty()) { askedDevice = -1; return false; }
        UsbSerialDriver d = drivers.get(0);
        UsbDevice dev = d.getDevice();
        if (!usb.hasPermission(dev)) {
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
            if (conn == null) return false;
            UsbSerialPort p = d.getPorts().get(0);
            p.open(conn);
            p.setParameters(BAUD, 8, UsbSerialPort.STOPBITS_1, UsbSerialPort.PARITY_NONE);
            // DTR e RTS spenti: sulla Heltec sono collegati al reset dell'ESP32, sul T-Deck certe
            // combinazioni lo mettono in modalita' programmazione
            try { p.setDTR(false); p.setRTS(false); } catch (Exception ignored) { }
            port = p;
            pending.reset();
            Log.i(TAG, "nodo collegato col cavo: " + d.getClass().getSimpleName());
            return true;
        } catch (Exception e) {
            Log.w(TAG, "cavo: apertura non riuscita", e);
            close();
            return false;
        }
    }

    synchronized void close() {
        try { if (port != null) port.close(); } catch (Exception ignored) { }
        try { if (conn != null) conn.close(); } catch (Exception ignored) { }
        port = null;
        conn = null;
    }

    /** Una richiesta al nodo dal cavo. Eccezione se il cavo non risponde (allora si prova la WiFi). */
    synchronized Reply request(String method, String path, byte[] body) throws Exception {
        if (port == null) throw new IllegalStateException("cavo non collegato");
        int id = nextId++;
        byte[] b = body != null ? body : new byte[0];
        byte[] head = ("\u0001NAQ " + id + " " + method + " " + path.replace(" ", "%20") + " " + b.length + "\n")
            .getBytes(StandardCharsets.UTF_8);
        try {
            // Scarta quello che e' rimasto dalle richieste precedenti (scritte di controllo)
            while (port.read(rx, 1) > 0) { }
            pending.reset();
            byte[] all = new byte[head.length + b.length];
            System.arraycopy(head, 0, all, 0, head.length);
            System.arraycopy(b, 0, all, head.length, b.length);
            port.write(all, 2000);
            return readReply(id);
        } catch (java.io.IOException e) {
            close();   // cavo staccato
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

    private boolean readMore() throws java.io.IOException {
        int n = port.read(rx, 200);
        if (n > 0) { pending.write(rx, 0, n); return true; }
        return false;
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
