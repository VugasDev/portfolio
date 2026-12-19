---
title: Vaultwarden self-hosted absichern
description: Eigenen Passwort-Manager betreiben — Vaultwarden hinter Reverse-Proxy, mit Login-Limit, zweitem Faktor und verschlüsseltem restic-Backup.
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

> **Hinweis:** Ein selbst gehosteter Passwort-Manager ist ein hochsensibler Dienst. Setze ihn nur
> ein, wenn du Reverse-Proxy, Updates und vor allem **getestete Backups** zuverlässig betreiben
> kannst — ein verlorener oder kompromittierter Tresor wiegt schwerer als die Cloud-Bequemlichkeit.

**Vaultwarden** ist eine schlanke, in Rust geschriebene Reimplementierung des Bitwarden-Servers.
Die offiziellen Bitwarden-Clients (Browser-Extension, Mobil-App, CLI) verbinden sich ganz normal —
nur liegt der Tresor auf deiner Hardware. Dieser Guide zeigt ein abgesichertes Setup.

## Architektur

```
Client ──TLS──▶ Reverse-Proxy ──HTTP──▶ Vaultwarden ──▶ Daten-Volume
                                              │
                                         restic ──▶ Offsite (verschlüsselt)
```

## 1. Vaultwarden als Container

```yaml
services:
  vaultwarden:
    image: vaultwarden/server:latest
    environment:
      DOMAIN: "https://vault.example.com"
      SIGNUPS_ALLOWED: "true"       # nach dem ersten Account auf "false"!
      ADMIN_TOKEN: "<argon2-hash>"  # jedes $ im Hash als $$ schreiben
    volumes:
      - ./vw-data:/data
    restart: unless-stopped
    # KEIN direktes Port-Mapping nach außen — nur der Proxy spricht mit dem Container
```

Sobald der Proxy aus Abschnitt 2 läuft, den ersten Account anlegen, dann `SIGNUPS_ALLOWED` auf
`"false"` setzen und den Container mit `docker compose up -d` neu erstellen, damit niemand sonst Konten
registrieren kann. Das Admin-Panel (`/admin`) nur mit gehashtem `ADMIN_TOKEN` betreiben. Den Hash erzeugt
`docker run --rm -it vaultwarden/server /vaultwarden hash`.

## 2. Reverse-Proxy mit TLS

Vaultwarden selbst spricht intern nur HTTP. Ein vorgelagerter Reverse-Proxy (Caddy, nginx, Traefik)
terminiert TLS und reicht weiter. Mit Caddy im selben Docker-Netz sind das wenige Zeilen:

```
vault.example.com {
    reverse_proxy vaultwarden:80 {
        header_up X-Real-IP {remote_host}
    }
}
```

Wichtig: Der Proxy muss die **echte Client-IP** durchreichen. Vaultwarden liest sie aus `X-Real-IP`,
und Caddy setzt diese Kopfzeile nicht von selbst. Ohne sie sieht das Login-Limit im nächsten Schritt
nur den Proxy und zählt alle Nutzer zusammen.

## 3. Schutz gegen Passwortraten

Ein erreichbarer Login ist ein Brute-Force-Ziel. Eine Sperre gehört an den Reverse-Proxy, nicht an
den Tresor. Die frühere fail2ban-Anleitung an dieser Stelle hat in diesem Aufbau nicht zuverlässig
geschützt. Gegen Passwortraten helfen das Login-Limit von Vaultwarden und ein zweiter Faktor.

Das Login-Limit ist von Haus aus aktiv und zählt pro IP-Adresse. Einstellen lässt es sich mit zwei
Variablen, hier mit den Standardwerten aus der
[offiziellen Vorlage](https://github.com/dani-garcia/vaultwarden/blob/main/.env.template):

```yaml
    environment:
      LOGIN_RATELIMIT_SECONDS: "60"    # im Schnitt eine Anfrage pro Minute und IP-Adresse
      LOGIN_RATELIMIT_MAX_BURST: "10"  # so viele dürfen kurz hintereinander kommen
```

Login und zweiter Faktor zählen beide mit, deshalb sollte `LOGIN_RATELIMIT_MAX_BURST` mindestens 2
sein. Weil das Limit pro Adresse gilt, bremst es Angriffe von vielen Adressen kaum. Dafür ist der
zweite Faktor da: Jedes Konto schaltet ihn im Web-Tresor selbst ein.

## 4. Verschlüsseltes Backup mit restic

Der Tresor ist nur so gut wie sein wiederherstellbares Backup. restic verschlüsselt clientseitig und
dedupliziert. Vaultwarden schreibt in eine SQLite-Datenbank, deshalb hält das Skript den Container vor
der Sicherung kurz an (`/usr/local/bin/vaultwarden-backup.sh`, ausführbar mit `chmod 700`):

```bash
#!/usr/bin/env bash
set -euo pipefail
export RESTIC_REPOSITORY="<offsite-repo>"   # einmalig mit "restic init" angelegt
export RESTIC_PASSWORD_FILE="/root/.restic-pass"

cd /pfad/zu   # Ordner mit der Compose-Datei und vw-data
# Datenbankdateien nur im Ruhezustand sichern, sonst kann die Kopie unbrauchbar sein
trap 'docker compose start vaultwarden' EXIT   # startet den Dienst auch nach einem Fehler wieder
docker compose stop vaultwarden
restic backup /pfad/zu/vw-data
docker compose start vaultwarden
trap - EXIT
restic forget --keep-daily 7 --keep-weekly 4 --prune
```

Per systemd-Timer oder Cron täglich ausführen.

> **Das Restore einmal echt durchspielen.** Leeres Volume, `restic restore` zurück, Container starten,
> einloggen. Ein nie getestetes Backup ist nur eine Hoffnung mit Speicherverbrauch.

## 5. Härtung — Checkliste

- [ ] `SIGNUPS_ALLOWED=false` nach dem ersten Account
- [ ] Admin-Panel mit gehashtem Token (oder ganz deaktiviert)
- [ ] Kein direktes Port-Mapping — nur über den Reverse-Proxy erreichbar
- [ ] Dienst in einem eigenen Netz-Segment, nicht zwischen IoT-Geräten
- [ ] Zweiter Faktor für jedes Konto aktiv
- [ ] Login-Limit aktiv, und der Proxy reicht die echte Client-IP als `X-Real-IP` durch
- [ ] restic-Backup automatisiert, Container dabei angehalten **und** Restore getestet
- [ ] Container-Image regelmäßig aktualisieren

## Fazit

Mit Reverse-Proxy, zweitem Faktor und erprobtem restic-Backup wird aus „ich hoste meine Passwörter selbst"
ein Setup, dem man wirklich vertrauen kann. Der Aufwand liegt nicht im Aufsetzen, sondern in der
Disziplin: Updates, Monitoring und ein Backup, das du auch zurückspielen kannst.
