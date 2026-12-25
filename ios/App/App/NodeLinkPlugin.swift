import Foundation
import Capacitor

/// Collegamento al nodo Heltec sulla sua WiFi (JavaScript: Capacitor.Plugins.NodeLink), come
/// NodeLinkPlugin.java su Android.
///
/// La WiFi del nodo non ha internet e l'iPhone può tenere i dati mobili come rete principale: la
/// sessione usata qui non può passare dai dati mobili, quindi le richieste al nodo vanno sulla WiFi,
/// mentre carte online e meteo (WebView) continuano a usare la rete normale del telefono.
@objc(NodeLinkPlugin)
class NodeLinkPlugin: CAPInstancePlugin, CAPBridgedPlugin {
    static let defaultHost = "192.168.4.1"

    let identifier = "NodeLinkPlugin"
    let jsName = "NodeLink"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "setHost", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "request", returnType: CAPPluginReturnPromise)
    ]

    private let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.allowsCellularAccess = false
        config.waitsForConnectivity = false
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.timeoutIntervalForRequest = 6
        config.timeoutIntervalForResource = 15
        config.httpMaximumConnectionsPerHost = 3
        // Nessun proxy: il nodo è sempre sulla rete locale.
        config.connectionProxyDictionary = [:]
        return URLSession(configuration: config)
    }()

    /// Su iOS l'indirizzo del nodo arriva a ogni richiesta (`host`): qui non c'è nulla da salvare.
    @objc func setHost(_ call: CAPPluginCall) {
        call.resolve()
    }

    /// { host, method, path, contentType, body, binary } → { status, contentType, body | base64 }
    @objc func request(_ call: CAPPluginCall) {
        let host = call.getString("host") ?? Self.defaultHost
        let path = call.getString("path") ?? "/"
        let method = call.getString("method") ?? "GET"
        let binary = call.getBool("binary") ?? false
        guard let url = URL(string: "http://\(host)\(path)") else {
            call.reject("Indirizzo del nodo non valido: \(host)")
            return
        }
        var request = URLRequest(url: url)
        request.httpMethod = method
        if method != "GET", let body = call.getString("body") {
            request.httpBody = body.data(using: .utf8)
            request.setValue(call.getString("contentType") ?? "application/x-www-form-urlencoded",
                             forHTTPHeaderField: "Content-Type")
        }
        session.dataTask(with: request) { data, response, error in
            guard let http = response as? HTTPURLResponse, error == nil else {
                call.reject("Nodo non raggiungibile: \(error?.localizedDescription ?? "nessuna risposta")")
                return
            }
            let data = data ?? Data()
            let type = http.value(forHTTPHeaderField: "Content-Type")
            if binary {
                call.resolve([
                    "status": http.statusCode,
                    "contentType": type ?? "application/octet-stream",
                    "base64": data.base64EncodedString()
                ])
            } else {
                call.resolve([
                    "status": http.statusCode,
                    "contentType": type ?? "application/json",
                    "body": String(decoding: data, as: UTF8.self)
                ])
            }
        }.resume()
    }
}
