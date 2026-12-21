package it.tecnoproget.navigatecorebasic

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/**
 * Collegamento al nodo Heltec sulla sua rete WiFi.
 *
 * La WiFi del nodo non ha internet, quindi Android tende a mandare il traffico sui dati mobili:
 * qui si tiene da parte la rete WiFi e le richieste al nodo passano da lei, mentre carte online
 * e meteo continuano a usare la rete normale del telefono.
 */
class NodeLink(context: Context) {
    private val cm = context.getSystemService(ConnectivityManager::class.java)
    private val prefs = context.getSharedPreferences("navigate", Context.MODE_PRIVATE)

    @Volatile var wifi: Network? = null
        private set

    var host: String
        get() = prefs.getString("node.host", DEFAULT_HOST) ?: DEFAULT_HOST
        set(v) { prefs.edit().putString("node.host", v.trim().ifEmpty { DEFAULT_HOST }).apply() }

    private val callback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) { wifi = network }
        override fun onLost(network: Network) { if (wifi == network) wifi = null }
    }

    fun start() {
        val req = NetworkRequest.Builder()
            .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
            .removeCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .build()
        cm.registerNetworkCallback(req, callback)
    }

    fun stop() {
        runCatching { cm.unregisterNetworkCallback(callback) }
    }

    data class Reply(val status: Int, val contentType: String, val body: String)

    /** Una richiesta HTTP al nodo. Va chiamata fuori dal thread principale. */
    @Throws(IOException::class)
    fun request(method: String, path: String, contentType: String?, body: String?): Reply {
        val url = URL("http://$host$path")
        val net = wifi
        val conn = (net?.openConnection(url) ?: url.openConnection()) as HttpURLConnection
        try {
            conn.requestMethod = method
            conn.connectTimeout = 3000
            conn.readTimeout = 6000
            conn.useCaches = false
            if (body != null && method != "GET") {
                conn.doOutput = true
                conn.setRequestProperty("Content-Type", contentType ?: "application/x-www-form-urlencoded")
                conn.outputStream.use { it.write(body.toByteArray()) }
            }
            val status = conn.responseCode
            val stream = if (status >= 400) conn.errorStream else conn.inputStream
            val text = stream?.bufferedReader()?.use { it.readText() } ?: ""
            return Reply(status, conn.contentType ?: "application/json", text)
        } finally {
            conn.disconnect()
        }
    }

    companion object {
        const val DEFAULT_HOST = "192.168.4.1"
    }
}
