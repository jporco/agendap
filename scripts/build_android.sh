#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
TOOLS="$ROOT/.runtime/android-tools"
export JAVA_HOME="${AGENDA_JAVA_HOME:-$TOOLS/jdk-21.0.12.1+1}"
export ANDROID_HOME="${AGENDA_ANDROID_HOME:-$TOOLS/sdk}"
export PATH="$JAVA_HOME/bin:$PATH"
GRADLE="${AGENDA_GRADLE:-$TOOLS/gradle-8.11.1/bin/gradle}"
if [[ ! -x "$GRADLE" || ! -x "$JAVA_HOME/bin/java" || ! -d "$ANDROID_HOME/platforms/android-35" ]]; then
  echo 'Ferramentas ausentes. Execute scripts/setup_android.sh.' >&2
  exit 1
fi
MODE="${1:-release}"
case "$MODE" in
  debug) "$GRADLE" -p "$ROOT/android" --no-daemon --console=plain assembleDebug assembleDebugAndroidTest; exit ;;
  check) "$GRADLE" -p "$ROOT/android" --no-daemon --console=plain lintDebug; exit ;;
  release) ;;
  *) echo 'Uso: scripts/build_android.sh [release|debug|check]' >&2; exit 2 ;;
esac
SIGNING="$ROOT/.runtime/android-signing"
umask 077
mkdir -p "$SIGNING"
if [[ ! -f "$SIGNING/release.jks" ]]; then
  if [[ -f "$ROOT/PontoCom-Agenda.apk" || -f "$ROOT/android/signing-certificate.sha256" ]]; then
    echo 'A chave original está ausente. Restaure o backup de android-signing; não gere outra para atualizar instalações existentes.' >&2
    exit 1
  fi
  openssl rand -hex -out "$SIGNING/password" 32
  "$JAVA_HOME/bin/keytool" -genkeypair -keystore "$SIGNING/release.jks" -storetype PKCS12 -storepass:file "$SIGNING/password" -keypass:file "$SIGNING/password" -alias agenda -keyalg RSA -keysize 3072 -validity 10000 -dname 'CN=Ponto Com Agenda, O=Ponto Com Informatica, C=BR'
fi
export AGENDA_KEYSTORE="$SIGNING/release.jks"
export AGENDA_STORE_PASSWORD="$(<"$SIGNING/password")"
CERTIFICATE="$($JAVA_HOME/bin/keytool -exportcert -keystore "$SIGNING/release.jks" -alias agenda -storepass:file "$SIGNING/password" | sha256sum | cut -d ' ' -f1)"
if [[ -f "$ROOT/android/signing-certificate.sha256" ]]; then
  if [[ "$(tr -d '\n' < "$ROOT/android/signing-certificate.sha256")" != "$CERTIFICATE" ]]; then echo 'Certificado diferente do original. Publicação bloqueada.' >&2; exit 1; fi
else
  printf '%s\n' "$CERTIFICATE" > "$ROOT/android/signing-certificate.sha256"
  chmod 644 "$ROOT/android/signing-certificate.sha256"
fi
"$GRADLE" -p "$ROOT/android" --no-daemon --console=plain assembleRelease
unset AGENDA_STORE_PASSWORD
APK="$ROOT/android/app/build/outputs/apk/release/app-release.apk"
"$ANDROID_HOME/build-tools/35.0.0/apksigner" verify --verbose --print-certs "$APK"
VERSION="$(sed -n 's/^versionName=//p' "$ROOT/android/version.properties")"
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+([.-][A-Za-z0-9]+)*$ ]] || { echo 'Nome de versão inválido.' >&2; exit 2; }
mkdir -p "$ROOT/android/releases"
chmod 755 "$ROOT/android/releases"
cp "$APK" "$ROOT/android/releases/PontoCom-Agenda-$VERSION.apk"
cp "$APK" "$ROOT/PontoCom-Agenda.apk"
chmod 644 "$ROOT/PontoCom-Agenda.apk" "$ROOT/android/releases/PontoCom-Agenda-$VERSION.apk"
python3 - "$ROOT" "$VERSION" <<'PY'
import hashlib, json, pathlib, sys
root = pathlib.Path(sys.argv[1]); version = sys.argv[2]
apk = root / 'android' / 'releases' / f'PontoCom-Agenda-{version}.apk'
properties = dict(line.split('=', 1) for line in (root / 'android/version.properties').read_text().splitlines() if '=' in line)
metadata = {'version_code': int(properties['versionCode']), 'version_name': version, 'file': apk.name, 'size': apk.stat().st_size, 'sha256': hashlib.sha256(apk.read_bytes()).hexdigest()}
temp = apk.parent / 'latest.json.tmp'
temp.write_text(json.dumps(metadata, indent=2) + '\n')
temp.replace(apk.parent / 'latest.json')
PY
chmod 644 "$ROOT/android/releases/latest.json"
sha256sum "$ROOT/PontoCom-Agenda.apk"
echo 'APK assinado gerado. Preserve o backup privado de .runtime/android-signing para todas as próximas versões.'
