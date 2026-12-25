# Navigate Core Junior — app del sistema Navigate Core Basic (Android, iOS pronto)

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
  al nodo sulla sua WiFi anche se quella rete non ha internet; su iOS lo stesso plugin è in
  `ios/App/App/NodeLinkPlugin.swift`.
- **Nodo**: indirizzo predefinito `192.168.4.1` (WiFi del nodo).

## Compilare

Ogni push compila con GitHub Actions l'APK di prova (artefatto
`navigate-core-basic-android-debug`). La versione iOS si compila su un Mac con Xcode 26
(`npx cap sync ios`, poi `npx cap open ios`; in Signing & Capabilities scegliere il proprio Team).
In locale (Node 24): `npm ci`, poi `npx cap sync` e `npx cap open android` o `npx cap open ios`.

## Stato

0.1.0: Home con barca 3D e pannello luci (solo disegno, non comanda niente), plancia (velocità, prua, sbandamento, bussola/strada/radar), carta con barche LoRa, allarme di collisione, chat LoRa, carteggio, ancora, impostazioni con indirizzo del nodo. Già tolti: pannello elettrico, relè, comando delle luci, strumenti, pilota, telecamere, giornale, Setup del core.
Da fare: MOB e ancora sul nodo (oggi parlano con le API del core), allarmi con suono anche a schermo spento,
carte offline, Bluetooth/USB. Pubblicata solo per Android; iOS (iPhone e iPad) da provare.
