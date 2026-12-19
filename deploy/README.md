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
- **Disk full:** `deploy.sh` trims the build cache to 5 GB before each build. To empty it completely: `docker builder prune -a -f` (the next build then takes a few minutes).
- **nginx 502 on /webhook:** portfolio-webhook container is down → `docker compose up -d webhook`.

## Secrets

Seit 2026-11-19 (BL-037) entsteht die `.env` auf LXC 115 aus Vaultwarden:

    /opt/portfolio/deploy/vault-sync-env.sh --dry-run   # sind alle Secrets lesbar?
    /opt/portfolio/deploy/vault-sync-env.sh --pruefen   # Abgleich mit der bestehenden .env (ohne Werte)
    /opt/portfolio/deploy/vault-sync-env.sh             # .env schreiben (0600, atomar)

Geheim und im Vault sind `portfolio-WEBHOOK_SECRET`, `portfolio-NEWT_SECRET` und
`portfolio-OAUTH_CLIENT_SECRET`. Die übrigen Werte (`NEWT_ID`, `OAUTH_CLIENT_ID`, `ORIGINS`,
`REDIRECT_URL`) sind Konstanten im Skript. Gelesen wird mit `vault-get` über den zentralen
Server auf LXC 120. Der Schlüssel `/root/.ssh/vault-get` darf nur Items `portfolio-*` lesen.
Ein Secret ändern: neuen Wert per `vault-put portfolio-<VAR>` ablegen, dann das Skript
ausführen und die Container neu starten (`docker compose up -d`).

Der frühere, nie in Betrieb genommene `bw serve`-Weg wurde 2026-08-08 entfernt.
