#!/usr/bin/env bash
# Mostra cosa è cambiato nella grafica di Navigate Core (ui/) rispetto alla copia dell'app.
# Uso: tools/sync-ui.sh ../navigate-core
# La copia dell'app ha modifiche proprie (app-bridge.js, node-source.js, source.js, safety.js e le
# pagine tolte), quindi non si sovrascrive alla cieca: si guardano le differenze e si riportano a mano.
set -euo pipefail
CORE="${1:?percorso del repository Navigate-Core}"
diff -ru "$CORE/ui" "$(dirname "$0")/../app/src/main/assets/ui" || true
