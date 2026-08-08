# Auto-Deploy Setup

## Flow

```
  GitHub push (main)
       │
       ▼
  https://vugas.de/webhook
       │
       ▼
  nginx → portfolio-webhook:9000
       │      (HMAC verify, write .deploy-trigger)
       ▼
  systemd-path watches /opt/portfolio/.deploy-trigger
       │
       ▼
  portfolio-deploy.service  →  deploy.sh: git fetch/reset (Host, SSH-Key) + docker compose up -d --build portfolio
```

Only the host runs `docker compose` **and** the git update — the repo is private, and the host
has the SSH key. The webhook container only writes the trigger file; it never touches git, ssh,
or the docker socket.

## One-time install (on LXC 115)

```bash
sudo cp /opt/portfolio/deploy/portfolio-deploy.service /etc/systemd/system/
sudo cp /opt/portfolio/deploy/portfolio-deploy.path    /etc/systemd/system/
sudo chmod +x /opt/portfolio/deploy/deploy.sh
sudo systemctl daemon-reload
sudo systemctl enable --now portfolio-deploy.path
```

Verify:
```bash
systemctl status portfolio-deploy.path
journalctl -u portfolio-deploy.service -f
```

## Configure the GitHub webhook

Repo → Settings → Webhooks → Add webhook
- **Payload URL:** `https://vugas.de/webhook`
- **Content type:** `application/json`
- **Secret:** value of `WEBHOOK_SECRET` from `/opt/portfolio/.env`
- **Events:** Just the `push` event
- **Active:** ✓

GitHub sends a ping on creation. Check:
```bash
docker compose logs webhook --tail 20
```
Expect `[webhook] ping` and `pong` response.

## Manual trigger (for testing)

```bash
touch /opt/portfolio/.deploy-trigger
# systemd-path fires → service runs → container rebuilds
```

## Troubleshooting

- **Trigger file stays:** deploy failed. Inspect `/opt/portfolio/deploy.log`.
- **Webhook returns 401:** secret mismatch between GitHub + `.env`.
- **nginx 502 on /webhook:** portfolio-webhook container is down → `docker compose up -d webhook`.

## Secrets

Die `.env` auf LXC 115 wird derzeit **von Hand gepflegt** (`chmod 600`). Die erwarteten
Variablen stehen in `.env.example`.

Hier stand früher eine Anleitung zur Generierung aus Vaultwarden über `bw serve`. Diese
Kette war **nie in Betrieb**: Auf LXC 115 gibt es weder ein `bw`-Binary noch eine
`bw-serve`-Unit noch ein Master-Passwort, und im Vault existiert kein einziges
`portfolio-*` Item. Die vier zugehörigen Skripte (`bw-serve-wrapper.sh`,
`bw-serve.service`, `bw-sync-env.sh`, `refresh-secrets.sh`) wurden am 2026-08-08
entfernt, weil sie beim Aufruf ohnehin abgebrochen wären.

Der Anschluss an den Vault ist als **BL-037** geplant und läuft dann über `bw-get` — den
zentralen Zugriffsweg über LXC 120, den alle Projekte gemeinsam nutzen. Anleitung:
`vault/bw-get/README.md`. Als Vorlage dient `status-dashboard/deploy/bw-sync-env.sh`.
