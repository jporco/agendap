#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
TOOLS="$ROOT/.runtime/android-tools"
mkdir -p "$TOOLS"
fetch() {
  local url="$1" output="$2" hash="$3"
  if [[ ! -f "$output" ]]; then curl --fail --location --retry 3 "$url" -o "$output"; fi
  if [[ "$(sha256sum "$output" | cut -d ' ' -f1)" != "$hash" ]]; then echo "Checksum inválido: $output" >&2; exit 1; fi
}
fetch 'https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.12.1%2B1/OpenJDK21U-jdk_x64_linux_hotspot_21.0.12.1_1.tar.gz' "$TOOLS/jdk.tar.gz" 'ce79869e1307ed8ee1e2baa86a412b1eb5b75d10a01006d788a6f968bcfaee94'
if [[ ! -d "$TOOLS/jdk-21.0.12.1+1" ]]; then tar -xzf "$TOOLS/jdk.tar.gz" -C "$TOOLS"; fi
fetch 'https://dl.google.com/android/repository/commandlinetools-linux-15859902_latest.zip' "$TOOLS/commandline.zip" '4e4c464f145a7512b57d088ac6c278c03c9eea610886b35a5e0804e74eedf583'
if [[ ! -d "$TOOLS/sdk/cmdline-tools/latest" ]]; then
  mkdir -p "$TOOLS/sdk/cmdline-tools"
  unzip -q "$TOOLS/commandline.zip" -d "$TOOLS/sdk/cmdline-tools"
  mv "$TOOLS/sdk/cmdline-tools/cmdline-tools" "$TOOLS/sdk/cmdline-tools/latest"
fi
if [[ ! -f "$TOOLS/gradle.sha256" ]]; then curl -fL 'https://services.gradle.org/distributions/gradle-8.11.1-bin.zip.sha256' -o "$TOOLS/gradle.sha256"; fi
fetch 'https://services.gradle.org/distributions/gradle-8.11.1-bin.zip' "$TOOLS/gradle.zip" "$(tr -d '\n' < "$TOOLS/gradle.sha256")"
if [[ ! -d "$TOOLS/gradle-8.11.1" ]]; then unzip -q "$TOOLS/gradle.zip" -d "$TOOLS"; fi
export JAVA_HOME="$TOOLS/jdk-21.0.12.1+1"
export ANDROID_HOME="$TOOLS/sdk"
"$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" --sdk_root="$ANDROID_HOME" --licenses
"$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" --sdk_root="$ANDROID_HOME" 'platforms;android-35' 'build-tools;35.0.0' 'platform-tools'
