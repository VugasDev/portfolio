#!/usr/bin/env bash
# vault-sync-env.sh — erzeugt $DEPLOY_DIR/.env aus Vaultwarden über vault-get (BL-037).
# Hält selbst KEINE Secrets. Der Schlüssel /root/.ssh/vault-get auf LXC 115 darf nur Items `portfolio-*` lesen.
#
#   DEPLOY_DIR  default /opt/portfolio
#   --dry-run   prüft nur, ob alle Secrets lesbar sind, schreibt nichts
#   --pruefen   vergleicht mit der bestehenden .env (nur „gleich“/„abweichend“ je Variable, nie Werte)
#
# Secrets liegen als Vaultwarden-Items `portfolio-<VAR>`; die übrigen Werte sind Konstanten (keine Geheimnisse).
set -euo pipefail

DEPLOY_DIR="${DEPLOY_DIR:-/opt/portfolio}"
VAULT_GET="${VAULT_GET:-/usr/local/bin/vault-get}"
MODUS="${1:-}"
case "$MODUS" in ""|--dry-run|--pruefen) ;; *) echo "Aufruf: $0 [--dry-run|--pruefen]" >&2; exit 2 ;; esac

# Reihenfolge der .env; Wert "@vault" = aus Vaultwarden (Item portfolio-<VAR>)
ZEILEN=(
  "WEBHOOK_SECRET=@vault"
  "NEWT_ID=66yag17uj4k5yd5"
  "NEWT_SECRET=@vault"
  "OAUTH_CLIENT_ID=Ov23liwoSGUTmfBTsIB4"
  "OAUTH_CLIENT_SECRET=@vault"
  "ORIGINS=https://vugas.de"
  "REDIRECT_URL=https://vugas.de/api/callback"
)

die() { echo "[vault-sync-env] FEHLER: $*" >&2; exit 1; }

# Erst vollständig sammeln, dann schreiben – ein fehlendes Secret darf die .env nie halb überschreiben.
declare -a AUS=()
for z in "${ZEILEN[@]}"; do
  var="${z%%=*}"; wert="${z#*=}"
  if [ "$wert" = "@vault" ]; then
    wert="$("$VAULT_GET" "portfolio-$var")" || die "Secret 'portfolio-$var' nicht lesbar (vault-get Exit $?)"
    [ -n "$wert" ] || die "Secret 'portfolio-$var' ist leer"
    [ "$MODUS" = "--dry-run" ] && echo "[vault-sync-env] OK: portfolio-$var"
  fi
  AUS+=("$var=$wert")
done

if [ "$MODUS" = "--dry-run" ]; then
  echo "[vault-sync-env] dry-run: alle Secrets vorhanden, nichts geschrieben."; exit 0
fi
if [ "$MODUS" = "--pruefen" ]; then
  rc=0
  for z in "${AUS[@]}"; do
    var="${z%%=*}"
    if grep -qxF -- "$z" "$DEPLOY_DIR/.env" 2>/dev/null; then echo "gleich      $var"; else echo "abweichend  $var"; rc=1; fi
  done
  exit "$rc"
fi

tmp="$DEPLOY_DIR/.env.tmp.$$"
trap 'rm -f "$tmp"' EXIT
( umask 077; printf '%s\n' "${AUS[@]}" > "$tmp" )
mv -f "$tmp" "$DEPLOY_DIR/.env"
trap - EXIT
echo "[vault-sync-env] .env geschrieben ($DEPLOY_DIR/.env, ${#AUS[@]} Variablen, Rechte 600)."
