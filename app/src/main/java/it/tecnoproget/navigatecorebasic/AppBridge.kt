package it.tecnoproget.navigatecorebasic

import android.webkit.JavascriptInterface
import android.webkit.WebView
import org.json.JSONObject
import java.util.concurrent.Executors

/**
 * Ponte fra la grafica web e il telefono, visibile in JavaScript come `NavigateApp`.
 * Le richieste al nodo sono asincrone: la risposta torna con window.__navReply(id, stato, tipo, testo).
 */
class AppBridge(private val web: WebView, private val node: NodeLink) {
    private val pool = Executors.newFixedThreadPool(3)

    @JavascriptInterface
    fun nodeHost(): String = node.host

    @JavascriptInterface
    fun setNodeHost(host: String) { node.host = host }

    @JavascriptInterface
    fun onNodeWifi(): Boolean = node.wifi != null

    @JavascriptInterface
    fun appVersion(): String = BuildConfig.VERSION_NAME

    @JavascriptInterface
    fun request(id: Int, method: String, path: String, contentType: String?, body: String?) {
        pool.execute {
            val js = try {
                val r = node.request(method, path, contentType, body)
                "window.__navReply($id,${r.status},${JSONObject.quote(r.contentType)},${JSONObject.quote(r.body)})"
            } catch (e: Exception) {
                "window.__navReply($id,0,'',${JSONObject.quote(e.message ?: "errore")})"
            }
            web.post { web.evaluateJavascript(js, null) }
        }
    }

    fun shutdown() = pool.shutdownNow()
}
