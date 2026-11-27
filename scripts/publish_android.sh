#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
HOST="${AGENDA_DEPLOY_HOST:-root@100.109.225.93}"
REMOTE='/opt/pontocomagendalj/android/releases'
"$ROOT/scripts/build_android.sh" release
# Upload APK before switching metadata. This publishes ONLY the Android release.
VERSION="$(sed -n 's/^versionName=//p' "$ROOT/android/version.properties")"
CODE="$(sed -n 's/^versionCode=//p' "$ROOT/android/version.properties")"
REMOTE_CODE="$(ssh -o BatchMode=yes "$HOST" '/opt/pontocomagendalj/.venv/bin/python -c '\''import json,pathlib; p=pathlib.Path("/opt/pontocomagendalj/android/releases/latest.json"); print(json.loads(p.read_text())["version_code"] if p.exists() else 0)'\''')"
if [[ ! "$CODE" =~ ^[0-9]+$ || ! "$REMOTE_CODE" =~ ^[0-9]+$ || "$CODE" -le "$REMOTE_CODE" ]]; then
  echo 'Aumente versionCode e versionName antes de publicar uma nova versão. A versão remota não foi alterada.' >&2
  exit 1
fi
ssh -o BatchMode=yes "$HOST" "install -d -o pontocomagenda -g pontocomagenda -m 755 '$REMOTE'"
rsync -a "$ROOT/android/releases/PontoCom-Agenda-$VERSION.apk" "$HOST:$REMOTE/"
rsync -a "$ROOT/android/releases/latest.json" "$HOST:$REMOTE/latest.json.next"
ssh -o BatchMode=yes "$HOST" "chown pontocomagenda:pontocomagenda '$REMOTE/PontoCom-Agenda-$VERSION.apk' '$REMOTE/latest.json.next' && chmod 644 '$REMOTE/PontoCom-Agenda-$VERSION.apk' '$REMOTE/latest.json.next' && mv '$REMOTE/latest.json.next' '$REMOTE/latest.json'"
echo 'Versão publicada. Os celulares detectam ao atualizar a agenda ou pela verificação periódica.'
