# Navigate Core Basic — app Android e iOS

App Android del sistema Navigate Core Basic per barche senza impianti: posizione e chat via LoRa,
allarmi di abbordo, carta. Le schede Heltec (firmware in
[Navigate-heltec-node](https://github.com/digitalimpresys/Navigate-heltec-node)) fanno da hardware,
l'interfaccia è questa app.

## Com'è fatta

- **Tecnologia**: [Capacitor](https://capacitorjs.com) 9, una sola grafica web per Android
  (`android/`) e iOS (`ios/`).
- **Grafica**: quella di Navigate Core per Linux/Raspberry (`ui/` del repository
  [Navigate-Core](https://github.com/digitalimpresys/Navigate-Core)), copiata in `www/`.
  L'app si apre sulla plancia (`www/nav.html`).
- **Dati**: al posto del core Linux c'è il nodo Heltec. `js/node-source.js` legge `/api/state` del
  nodo una volta al secondo e lo traduce nei valori della plancia; `js/app-bridge.js` manda le
  richieste `/api/…` al telefono: su Android il plugin `NodeLink` (`NodeLinkPlugin.java`) le passa
  al nodo sulla sua WiFi anche se quella rete non ha internet, su iOS `CapacitorHttp`.
- **Nodo**: indirizzo predefinito `192.168.4.1` (WiFi del nodo).

## Compilare

Ogni push compila con GitHub Actions l'APK di prova (artefatto
`navigate-core-basic-android-debug`) e la versione iOS per il simulatore, senza firma.
In locale (Node 24): `npm ci`, poi `npx cap sync` e `npx cap open android` o `npx cap open ios`.

## Stato

Scheletro 0.1.0: app, collegamento al nodo, plancia con barche LoRa e allarme di collisione.
Da fare: togliere le parti che non servono alla versione base (pannello elettrico, relè, luci,
strumenti, telecamere), chat, MOB e ancora sul nodo, allarmi con suono anche a schermo spento,
carte offline, Bluetooth/USB.
