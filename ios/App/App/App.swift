import SwiftUI
import Capacitor

@main
struct CapacitorApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) var appDelegate

    var body: some Scene {
        WindowGroup {
            // La pagina resta dentro l'area sicura (niente pulsanti sotto la tacca o la barra in
            // basso); ai bordi c'è lo sfondo dell'app, con l'ora e la batteria in chiaro.
            ZStack {
                Color(red: 11 / 255, green: 17 / 255, blue: 24 / 255)
                    .ignoresSafeArea()
                CapacitorView()
                    .ignoresSafeArea(.keyboard)
            }
                .preferredColorScheme(.dark)
                .onOpenURL { url in
                    SceneDelegateProxy.shared.handle(openURL: url)
                }
                .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
                    SceneDelegateProxy.shared.handle(userActivity: activity)
                }
        }
    }
}
