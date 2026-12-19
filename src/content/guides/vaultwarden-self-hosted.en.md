---
title: Securing a Self-Hosted Vaultwarden
description: Run your own password manager — Vaultwarden behind a reverse proxy, with a login rate limit, a second factor and encrypted restic backups.
date: 2026-06-03
difficulty: Fortgeschritten
tags:
  - vaultwarden
  - security
  - docker
  - backup
series: ''
order: null
draft: false
---

> **Note:** A self-hosted password manager is a highly sensitive service. Only run one if you can
> reliably operate a reverse proxy, updates and, above all, **tested backups** — a lost or
> compromised vault weighs more heavily than the convenience of the cloud.

**Vaultwarden** is a lean reimplementation of the Bitwarden server written in Rust. The official
Bitwarden clients (browser extension, mobile app, CLI) connect just as usual — except the vault
lives on your hardware. This guide shows a hardened setup.

## Architecture

```
Client ──TLS──▶ Reverse proxy ──HTTP──▶ Vaultwarden ──▶ data volume
                                              │
                                         restic ──▶ offsite (encrypted)
```

## 1. Vaultwarden as a container

```yaml
services:
  vaultwarden:
    image: vaultwarden/server:latest
    environment:
      DOMAIN: "https://vault.example.com"
      SIGNUPS_ALLOWED: "true"       # set to "false" after the first account!
      ADMIN_TOKEN: "<argon2-hash>"  # write every $ in the hash as $$
    volumes:
      - ./vw-data:/data
    restart: unless-stopped
    # NO direct port mapping to the outside — only the proxy talks to the container
```

Once the proxy from section 2 is running, create the first account, then set `SIGNUPS_ALLOWED` to
`"false"` and recreate the container with `docker compose up -d` so nobody else can register accounts. Only run the admin panel (`/admin`) with a
hashed `ADMIN_TOKEN`. `docker run --rm -it vaultwarden/server /vaultwarden hash` generates the hash.

## 2. Reverse proxy with TLS

Vaultwarden itself only speaks HTTP internally. A reverse proxy in front (Caddy, nginx, Traefik)
terminates TLS and forwards the traffic. With Caddy in the same Docker network, that's just a few
lines:

```
vault.example.com {
    reverse_proxy vaultwarden:80 {
        header_up X-Real-IP {remote_host}
    }
}
```

Important: the proxy must pass through the **real client IP**. Vaultwarden reads it from `X-Real-IP`,
and Caddy doesn't set that header on its own. Without it, the login rate limit in the next step only
sees the proxy and counts all users together.

## 3. Protection against password guessing

A reachable login is a brute-force target. Blocking belongs at the reverse proxy, not at the vault.
The fail2ban instructions that used to be here did not protect this setup reliably. What helps
against password guessing is Vaultwarden's login rate limit and a second factor.

The login rate limit is on by default and counts per IP address. Two variables control it, shown
here with the defaults from the
[official template](https://github.com/dani-garcia/vaultwarden/blob/main/.env.template):

```yaml
    environment:
      LOGIN_RATELIMIT_SECONDS: "60"    # on average one request per minute and IP address
      LOGIN_RATELIMIT_MAX_BURST: "10"  # this many may arrive in quick succession
```

The login and the second factor both count, so `LOGIN_RATELIMIT_MAX_BURST` should be at least 2.
Because the limit applies per address, it barely slows down attacks from many addresses. That's what
the second factor is for: each account turns it on itself in the web vault.

## 4. Encrypted backups with restic

The vault is only as good as its restorable backup. restic encrypts on the client side and
deduplicates. Vaultwarden writes to an SQLite database, so the script briefly stops the container before
the backup (`/usr/local/bin/vaultwarden-backup.sh`, made executable with `chmod 700`):

```bash
#!/usr/bin/env bash
set -euo pipefail
export RESTIC_REPOSITORY="<offsite-repo>"   # created once with "restic init"
export RESTIC_PASSWORD_FILE="/root/.restic-pass"

cd /path/to   # directory with the compose file and vw-data
# Only back up database files at rest, otherwise the copy may be unusable
trap 'docker compose start vaultwarden' EXIT   # restarts the service even after an error
docker compose stop vaultwarden
restic backup /path/to/vw-data
docker compose start vaultwarden
trap - EXIT
restic forget --keep-daily 7 --keep-weekly 4 --prune
```

Run it daily via a systemd timer or cron.

> **Actually run through a restore once.** Empty volume, `restic restore` back, start the
> container, log in. A backup that has never been tested is just a hope that uses disk space.

## 5. Hardening — checklist

- [ ] `SIGNUPS_ALLOWED=false` after the first account
- [ ] Admin panel with a hashed token (or disabled entirely)
- [ ] No direct port mapping — only reachable through the reverse proxy
- [ ] Service in its own network segment, not between IoT devices
- [ ] Second factor enabled for every account
- [ ] Login rate limit active, and the proxy passes the real client IP as `X-Real-IP`
- [ ] restic backup automated, container stopped while it runs **and** restore tested
- [ ] Update the container image regularly

## Conclusion

With a reverse proxy, a second factor and a proven restic backup, "I host my own passwords" turns into a
setup you can actually trust. The effort isn't in the setup, but in the discipline: updates,
monitoring and a backup you can actually restore.
