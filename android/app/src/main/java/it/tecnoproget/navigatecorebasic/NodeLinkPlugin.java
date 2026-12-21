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
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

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
 */
@CapacitorPlugin(name = "NodeLink")
public class NodeLinkPlugin extends Plugin {
    static final String DEFAULT_HOST = "192.168.4.1";

    private ConnectivityManager cm;
    private volatile Network wifi;
    private final ExecutorService pool = Executors.newFixedThreadPool(3);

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
    }

    @Override
    protected void handleOnDestroy() {
        try { cm.unregisterNetworkCallback(callback); } catch (Exception ignored) { }
        pool.shutdownNow();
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
        String method = call.getString("method", "GET");
        String path = call.getString("path", "/");
        String type = call.getString("contentType");
        String body = call.getString("body");
        boolean binary = Boolean.TRUE.equals(call.getBoolean("binary", false));
        pool.execute(() -> {
            HttpURLConnection conn = null;
            try {
                URL url = new URL("http://" + host() + path);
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
                call.reject("Nodo non raggiungibile: " + e.getMessage());
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }
}
