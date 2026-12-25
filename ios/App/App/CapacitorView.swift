import SwiftUI
import Capacitor

/// La pagina dell'app, con in più il collegamento al nodo (NodeLinkPlugin).
class NavigateViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(NodeLinkPlugin())
    }
}

struct CapacitorView: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> CAPBridgeViewController {
        NavigateViewController()
    }

    func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {}
}
