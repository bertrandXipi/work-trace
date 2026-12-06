#!/usr/bin/env bash
# Installation locale de « Garder et fermer » sur macOS (T118).
#
#   scripts/install-macos.sh [--vault <chemin-absolu>] [--with-worker] [--node <node-absolu>]
#                            [--prefix <dossier>] [--no-launchctl] [--dry-run]
#
# - copie l'hôte natif construit dans <prefix>/.local/share/work-trace/host/
#   (l'installation ne dépend plus de l'emplacement du dépôt de code) ;
# - écrit le manifest Native Messaging dans
#   <prefix>/Library/Application Support/Mozilla/NativeMessagingHosts/work_trace_host.json ;
# - crée <prefix>/.config/work-trace/host.json s'il n'existe pas (jamais écrasé) ;
# - --vault : initialise explicitement le vault (git init, structure, aucun remote) ;
# - --with-worker : copie le worker et installe un LaunchAgent (aiMode reste off
#   tant que ~/.config/work-trace/worker.json ne dit pas autre chose).
# <prefix> vaut $HOME par défaut. Aucun push, aucun remote, aucun accès réseau.
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
PREFIX="${HOME}"
VAULT=""
WITH_WORKER=0
LAUNCHCTL=1
DRY=0
NODE="$(command -v node || true)"

while [ $# -gt 0 ]; do
  case "$1" in
    --vault) VAULT="${2:?--vault <chemin>}"; shift 2 ;;
    --with-worker) WITH_WORKER=1; shift ;;
    --node) NODE="${2:?--node <chemin>}"; shift 2 ;;
    --prefix) PREFIX="${2:?--prefix <dossier>}"; shift 2 ;;
    --no-launchctl) LAUNCHCTL=0; shift ;;
    --dry-run) DRY=1; shift ;;
    -h|--help) sed -n '2,17p' "$0"; exit 0 ;;
    *) echo "option inconnue : $1" >&2; exit 64 ;;
  esac
done

case "$NODE" in /*) ;; *) echo "node introuvable ou chemin non absolu (utiliser --node)" >&2; exit 69 ;; esac
[ -x "$NODE" ] || { echo "node non exécutable : $NODE" >&2; exit 69; }
case "$PREFIX" in /*) ;; *) echo "--prefix doit être absolu" >&2; exit 64 ;; esac
if [ -n "$VAULT" ]; then case "$VAULT" in /*) ;; *) echo "--vault doit être absolu" >&2; exit 64 ;; esac; fi

SHARE="$PREFIX/.local/share/work-trace"
MANIFEST_DIR="$PREFIX/Library/Application Support/Mozilla/NativeMessagingHosts"
CONFIG_DIR="$PREFIX/.config/work-trace"
CONFIG="$CONFIG_DIR/host.json"
AGENT="$PREFIX/Library/LaunchAgents/local.work-trace.worker.plist"

run() { if [ "$DRY" = 1 ]; then printf '[dry-run]'; printf ' %q' "$@"; printf '\n'; else "$@"; fi; }
say() { echo "• $*"; }

# 1. Build si nécessaire.
if [ ! -f "$REPO/host/dist/main.js" ] || { [ "$WITH_WORKER" = 1 ] && [ ! -f "$REPO/worker/dist/cli.js" ]; }; then
  say "construction de l'hôte et du worker"
  run npm --prefix "$REPO" run build -w @work-trace/shared -w @work-trace/host -w @work-trace/worker
fi

# 2. Copie de l'hôte (wrapper + bundle) hors du dépôt de code.
say "hôte → $SHARE/host"
run mkdir -p "$SHARE/host/bin" "$SHARE/host/dist"
run cp "$REPO/host/bin/work-trace-host" "$SHARE/host/bin/work-trace-host"
run chmod 755 "$SHARE/host/bin/work-trace-host"
run cp "$REPO/host/dist/main.js" "$SHARE/host/dist/main.js"

# 3. Manifest Native Messaging (+ chemin absolu de node lu par le wrapper).
say "manifest natif → $MANIFEST_DIR/work_trace_host.json"
run "$NODE" "$SHARE/host/dist/main.js" install-manifest --manifest-dir "$MANIFEST_DIR" --node "$NODE"

# 4. Configuration de l'hôte : créée seulement si absente.
if [ -e "$CONFIG" ]; then
  say "configuration existante conservée : $CONFIG"
else
  VAULT_VALUE="${VAULT:-~/work-memory}"
  say "configuration → $CONFIG (vault : $VAULT_VALUE)"
  run mkdir -p "$CONFIG_DIR"
  if [ "$DRY" = 0 ]; then
    umask 077
    "$NODE" -e 'const [p, v] = process.argv.slice(1); require("fs").writeFileSync(p, JSON.stringify({ version: 1, vaultPath: v }, null, 2) + "\n", { flag: "wx", mode: 0o600 });' "$CONFIG" "$VAULT_VALUE"
  fi
fi

# 5. Vault : uniquement sur demande explicite.
if [ -n "$VAULT" ]; then
  say "initialisation du vault : $VAULT"
  run env WORK_TRACE_HOST_CONFIG="$CONFIG" "$NODE" "$SHARE/host/dist/main.js" init-vault "$VAULT"
fi

# 6. Worker facultatif + LaunchAgent.
if [ "$WITH_WORKER" = 1 ]; then
  say "worker → $SHARE/worker ; LaunchAgent → $AGENT"
  run mkdir -p "$SHARE/worker" "$(dirname "$AGENT")"
  run cp "$REPO/worker/dist/cli.js" "$SHARE/worker/cli.js"
  if [ "$DRY" = 0 ]; then
    cat > "$AGENT" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>local.work-trace.worker</string>
  <key>ProgramArguments</key>
  <array>
    <string>$NODE</string>
    <string>$SHARE/worker/cli.js</string>
    <string>process-pending</string>
    <string>--limit</string><string>10</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict><key>WORK_TRACE_HOST_CONFIG</key><string>$CONFIG</string></dict>
  <key>StartInterval</key><integer>3600</integer>
  <key>StandardErrorPath</key><string>$SHARE/worker.err.log</string>
  <key>StandardOutPath</key><string>$SHARE/worker.out.log</string>
</dict>
</plist>
PLIST
  fi
  if [ "$LAUNCHCTL" = 1 ]; then run launchctl load -w "$AGENT"; fi
fi

say "terminé. Étapes suivantes : docs/install.md (chargement de l'extension, test ping)."
