# Navigate Core Basic — app Android

App Android del sistema Navigate Core Basic per barche senza impianti: posizione e chat via LoRa,
allarmi di abbordo, carta. Le schede Heltec (firmware in
[Navigate-heltec-node](https://github.com/digitalimpresys/Navigate-heltec-node)) fanno da hardware,
l'interfaccia è questa app.

## Com'è fatta

- **Grafica**: quella di Navigate Core per Linux/Raspberry (`ui/` del repository
  [Navigate-Core](https://github.com/digitalimpresys/Navigate-Core)), copiata in
  `app/src/main/assets/ui` e mostrata in una WebView a tutto schermo.
- **Dati**: al posto del core Linux c'è il nodo Heltec. `js/node-source.js` legge `/api/state` del
  nodo una volta al secondo e lo traduce nei valori della plancia; `js/app-bridge.js` manda le
  richieste `/api/…` al telefono, che le passa al nodo sulla sua WiFi (`NodeLink.kt`) anche se
  quella rete non ha internet.
- **Nodo**: indirizzo predefinito `192.168.4.1` (WiFi del nodo).

## Compilare

Ogni push compila l'APK di prova con GitHub Actions (artefatto `navigate-core-basic-debug`).
In locale, con Android SDK: `./gradlew assembleDebug`.

## Stato

Scheletro 0.1.0: app, collegamento al nodo, plancia con barche LoRa e allarme di collisione.
Da fare: togliere le parti che non servono alla versione base (pannello elettrico, relè, luci,
strumenti, telecamere), chat, MOB e ancora sul nodo, allarmi con suono anche a schermo spento,
carte offline, Bluetooth/USB.
