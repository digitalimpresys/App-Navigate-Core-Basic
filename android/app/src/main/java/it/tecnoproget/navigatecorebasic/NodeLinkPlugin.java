package it.tecnoproget.navigatecorebasic;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PermissionState;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.util.Base64;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Collegamento al nodo Heltec sulla sua WiFi (JavaScript: Capacitor.Plugins.NodeLink).
 *
 * La WiFi del nodo non ha internet, quindi Android manderebbe il traffico sui dati mobili: qui si
 * tiene da parte la rete WiFi e le richieste al nodo passano da lei, mentre carte online e meteo
 * continuano a usare la rete normale del telefono.
 *
 * Da Android 17 le app fatte per Android 17 (targetSdk 37) raggiungono gli apparecchi della rete
 * locale solo con il permesso ACCESS_LOCAL_NETWORK ("Dispositivi nelle vicinanze"), da chiedere
 * all'utente: senza, ogni richiesta al nodo scade, mentre dal browser il nodo si apre.
 */
@CapacitorPlugin(name = "NodeLink", permissions = {
    @Permission(alias = "lan", strings = { "android.permission.ACCESS_LOCAL_NETWORK" })
})
public class NodeLinkPlugin extends Plugin {
    static final String DEFAULT_HOST = "192.168.4.1";

    private ConnectivityManager cm;
    private volatile Network wifi;
    private final ExecutorService pool = Executors.newFixedThreadPool(3);
    // Nodo attaccato col cavo USB: se c'e', le richieste passano da li' (CavoLink.java)
    private CavoLink cavo;
    private volatile String lastError = "";   // ultima richiesta WiFi: vuoto se riuscita
    private static boolean asked = false;     // il permesso si chiede da soli una volta per apertura dell'app

    private final ConnectivityManager.NetworkCallback callback = new ConnectivityManager.NetworkCallback() {
        @Override public void onAvailable(Network network) { wifi = network; }
        @Override public void onLost(Network network) { if (network.equals(wifi)) wifi = null; }
    };

    @Override
    public void load() {
        cm = getContext().getSystemService(ConnectivityManager.class);
        NetworkRequest req = new NetworkRequest.Builder()
            .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
            .removeCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .build();
        cm.registerNetworkCallback(req, callback);
        cavo = new CavoLink(getContext());
    }

    @Override
    protected void handleOnDestroy() {
        try { cm.unregisterNetworkCallback(callback); } catch (Exception ignored) { }
        pool.shutdownNow();
        if (cavo != null) cavo.close();
    }

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences("navigate", Context.MODE_PRIVATE);
    }

    private String host() {
        String h = prefs().getString("node.host", DEFAULT_HOST);
        return h == null || h.isEmpty() ? DEFAULT_HOST : h;
    }

    @PluginMethod
    public void info(PluginCall call) {
        JSObject r = new JSObject();
        r.put("host", host());
        r.put("wifi", wifi != null);
        r.put("cable", cavo != null && cavo.connected());
        r.put("cableState", cavo != null ? cavo.state() : "none");
        r.put("cableDetail", cavo != null ? cavo.detail() : "");
        r.put("lan", lanAllowed());
        r.put("error", lastError);
        r.put("android", Build.VERSION.RELEASE);
        call.resolve(r);
    }

    private boolean lanAllowed() {
        return Build.VERSION.SDK_INT < 37 || getPermissionState("lan") == PermissionState.GRANTED;
    }

    /** Chiede il permesso della rete locale se manca. { force } = chiesto col tasto in Impostazioni:
     *  se Android non mostra piu' la domanda si aprono le impostazioni dell'app. */
    @PluginMethod
    public void allowLan(PluginCall call) {
        boolean force = Boolean.TRUE.equals(call.getBoolean("force", false));
        if (lanAllowed() || (asked && !force)) { lanResult(call); return; }
        asked = true;
        requestPermissionForAlias("lan", call, "lanCallback");
    }

    @PermissionCallback
    private void lanCallback(PluginCall call) {
        if (!lanAllowed() && Boolean.TRUE.equals(call.getBoolean("force", false))
            && getPermissionState("lan") == PermissionState.DENIED) {
            getActivity().startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.fromParts("package", getContext().getPackageName(), null)));
        }
        lanResult(call);
    }

    private void lanResult(PluginCall call) {
        JSObject r = new JSObject();
        r.put("lan", lanAllowed());
        call.resolve(r);
    }

    @PluginMethod
    public void setHost(PluginCall call) {
        String h = call.getString("host", "").trim();
        prefs().edit().putString("node.host", h.isEmpty() ? DEFAULT_HOST : h).apply();
        call.resolve();
    }

    /** { method, path, contentType, body } → { status, contentType, body } */
    @PluginMethod
    public void request(PluginCall call) {
        String h = call.getString("host", "").trim();
        String host = h.isEmpty() ? host() : h;
        String method = call.getString("method", "GET");
        String path = call.getString("path", "/");
        String type = call.getString("contentType");
        String body = call.getString("body");
        boolean binary = Boolean.TRUE.equals(call.getBoolean("binary", false));
        pool.execute(() -> {
            // Prima il cavo, se il nodo e' attaccato; se non risponde si prova la WiFi
            if (cavo != null && cavo.ensureOpen(wifi != null)) {
                try {
                    CavoLink.Reply c = cavo.request(method, path,
                        body != null && !"GET".equals(method) ? body.getBytes(StandardCharsets.UTF_8) : null, wifi != null);
                    JSObject r = new JSObject();
                    r.put("status", c.status);
                    r.put("contentType", c.contentType);
                    r.put("via", "cavo");
                    if (binary) r.put("base64", Base64.encodeToString(c.body, Base64.NO_WRAP));
                    else r.put("body", new String(c.body, StandardCharsets.UTF_8));
                    call.resolve(r);
                    return;
                } catch (Exception e) {
                    android.util.Log.w("NodeLink", "cavo: " + e.getMessage() + ", provo la WiFi");
                }
            }
            HttpURLConnection conn = null;
            try {
                URL url = new URL("http://" + host + path);
                Network net = wifi;
                conn = (HttpURLConnection) (net != null ? net.openConnection(url) : url.openConnection());
                conn.setRequestMethod(method);
                conn.setConnectTimeout(3000);
                conn.setReadTimeout(6000);
                conn.setUseCaches(false);
                if (body != null && !"GET".equals(method)) {
                    conn.setDoOutput(true);
                    conn.setRequestProperty("Content-Type", type != null ? type : "application/x-www-form-urlencoded");
                    try (OutputStream os = conn.getOutputStream()) { os.write(body.getBytes(StandardCharsets.UTF_8)); }
                }
                int status = conn.getResponseCode();
                lastError = "";
                InputStream in = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
                JSObject r = new JSObject();
                if (binary) {
                    ByteArrayOutputStream bo = new ByteArrayOutputStream();
                    if (in != null) {
                        try (InputStream is = in) {
                            byte[] buf = new byte[8192];
                            int n;
                            while ((n = is.read(buf)) > 0) bo.write(buf, 0, n);
                        }
                    }
                    r.put("status", status);
                    r.put("contentType", conn.getContentType() != null ? conn.getContentType() : "application/octet-stream");
                    r.put("base64", Base64.encodeToString(bo.toByteArray(), Base64.NO_WRAP));
                    call.resolve(r);
                    return;
                }
                StringBuilder sb = new StringBuilder();
                if (in != null) {
                    try (BufferedReader br = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8))) {
                        char[] buf = new char[8192];
                        int n;
                        while ((n = br.read(buf)) > 0) sb.append(buf, 0, n);
                    }
                }
                r.put("status", status);
                r.put("contentType", conn.getContentType() != null ? conn.getContentType() : "application/json");
                r.put("body", sb.toString());
                call.resolve(r);
            } catch (Exception e) {
                lastError = String.valueOf(e.getMessage());
                call.reject("Nodo non raggiungibile: " + e.getMessage());
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }
}
