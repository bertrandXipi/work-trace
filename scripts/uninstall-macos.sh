#!/usr/bin/env bash
# Désinstallation de l'hôte natif et du planificateur (T119).
#
#   scripts/uninstall-macos.sh [--prefix <dossier>] [--purge-config] [--no-launchctl] [--dry-run]
#
# Retire : manifest Native Messaging, copie de l'hôte et du worker
# (<prefix>/.local/share/work-trace), LaunchAgent du worker.
# Conserve TOUJOURS le dépôt de connaissances (vault) ; conserve la
# configuration sauf --purge-config (qui ne touche pas non plus au vault).
set -euo pipefail

PREFIX="${HOME}"
PURGE=0
LAUNCHCTL=1
DRY=0
while [ $# -gt 0 ]; do
  case "$1" in
    --prefix) PREFIX="${2:?--prefix <dossier>}"; shift 2 ;;
    --purge-config) PURGE=1; shift ;;
    --no-launchctl) LAUNCHCTL=0; shift ;;
    --dry-run) DRY=1; shift ;;
    -h|--help) sed -n '2,10p' "$0"; exit 0 ;;
    *) echo "option inconnue : $1" >&2; exit 64 ;;
  esac
done
case "$PREFIX" in /*) ;; *) echo "--prefix doit être absolu" >&2; exit 64 ;; esac

SHARE="$PREFIX/.local/share/work-trace"
MANIFEST="$PREFIX/Library/Application Support/Mozilla/NativeMessagingHosts/work_trace_host.json"
AGENT="$PREFIX/Library/LaunchAgents/local.work-trace.worker.plist"
CONFIG_DIR="$PREFIX/.config/work-trace"

run() { if [ "$DRY" = 1 ]; then printf '[dry-run]'; printf ' %q' "$@"; printf '\n'; else "$@"; fi; }
say() { echo "• $*"; }

if [ -f "$AGENT" ]; then
  if [ "$LAUNCHCTL" = 1 ]; then run launchctl unload -w "$AGENT" || true; fi
  say "LaunchAgent retiré"
  run rm -f "$AGENT"
fi
if [ -f "$MANIFEST" ]; then
  say "manifest natif retiré"
  run rm -f "$MANIFEST"
fi
if [ -d "$SHARE" ]; then
  say "copie de l'hôte/worker retirée : $SHARE"
  run rm -rf "$SHARE"
fi
if [ "$PURGE" = 1 ] && [ -d "$CONFIG_DIR" ]; then
  say "configuration retirée : $CONFIG_DIR"
  run rm -rf "$CONFIG_DIR"
else
  say "configuration conservée : $CONFIG_DIR"
fi
say "le vault n'a pas été modifié."
