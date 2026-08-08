#!/bin/bash
# setup-homelab.sh
# Führt das Portfolio-Deployment auf dem Homelab durch.
# Ausführen als: bash setup-homelab.sh
# Voraussetzung: Docker + Docker Compose installiert, Git verfügbar

set -e

REPO="https://github.com/VugasDev/portfolio.git"
DEPLOY_DIR="/opt/portfolio"

echo "==> Portfolio Deployment auf Homelab"

# 1. Repo klonen falls noch nicht vorhanden
if [ ! -d "$DEPLOY_DIR" ]; then
  echo "--> Klone Repo nach $DEPLOY_DIR"
  git clone "$REPO" "$DEPLOY_DIR"
else
  echo "--> Repo bereits vorhanden, führe git pull durch"
  git -C "$DEPLOY_DIR" pull --ff-only
fi

# 2. .env prüfen
# Der Vault-Anschluss war hier nie in Betrieb: Auf LXC 115 gibt es weder bw-Binary
# noch Master-Passwort, und im Vault existiert kein portfolio-* Item. Die zugehörigen
# Skripte wurden am 2026-08-08 entfernt, weil sie beim Aufruf ohnehin abgebrochen
# hätten. Die .env wird derzeit von Hand gepflegt; der Anschluss über `bw-get`
# (siehe vault/bw-get/README.md) ist als BL-037 geplant.
if [ ! -f "$DEPLOY_DIR/.env" ]; then
  echo "FEHLER: $DEPLOY_DIR/.env fehlt." >&2
  echo "        Variablen siehe .env.example; Werte von Hand eintragen (chmod 600)." >&2
  exit 1
fi
echo "--> .env vorhanden"

# 3. Docker Compose starten
echo "--> Starte Docker Stack"
docker compose -f "$DEPLOY_DIR/docker-compose.yml" up -d --build

echo ""
echo "✅ Portfolio läuft auf http://$(hostname -I | awk '{print $1}'):3010"
echo "   Webhook-Endpoint: http://$(hostname -I | awk '{print $1}'):9000/webhook"
echo ""
echo "Nächste Schritte:"
echo "  1. Erreichbarkeit: Site (3010) und Webhook (9000) laufen über das interne Netz / IPsec (OPNsense)"
echo "  2. GitHub Webhook: https://github.com/VugasDev/portfolio/settings/webhooks"
echo "     Payload URL: https://<deine-domain>/webhook"
echo "     Secret: in Bitwarden (Item portfolio-WEBHOOK_SECRET) — muss mit dem GitHub-Webhook-Secret übereinstimmen"
echo "  3. GitHub OAuth App für Decap CMS /admin erstellen"
