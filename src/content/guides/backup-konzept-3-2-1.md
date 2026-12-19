---
title: Backups, die den Ernstfall überleben — 3-2-1 im Homelab
description: Ein Backup-Konzept nach der 3-2-1-Regel mit Proxmox vzdump, restic und rclone-crypt — mit automatischem Restore-Test für einen Dienst und Alert-Mails. Denn ungetestete Backups sind nur Hoffnung.
date: 2026-06-05
difficulty: Fortgeschritten
tags:
  - backup
  - restic
  - proxmox
  - self-hosting
series: ''
order: null
draft: false
---

> **Die unbequeme Wahrheit:** Ein Backup, dessen Restore nie durchgespielt wurde, ist kein
> Backup — es ist Hoffnung mit Zeitstempel. Dieser Guide baut deshalb für die
> restic-Sicherung einen Restore-Test fest ein, nicht als "irgendwann mal".

Die **3-2-1-Regel** ist der Klassiker unter den Backup-Strategien: **3** Kopien der Daten, auf
**2** verschiedenen Medien, davon **1** außer Haus. Dieser Guide zeigt, wie sich das im Homelab
mit Bordmitteln umsetzen lässt — auf VM-Ebene mit Proxmox **vzdump**, auf Applikations-Ebene mit
**restic**, offsite verschlüsselt über **rclone-crypt**.

## Architektur

```
Live-Daten (ZFS-Pool)                                    ── Kopie 1
   │
   ├── vzdump (wöchentlich) ──▶ separater ZFS-Mirror     ── Kopie 2 (anderes Medium)
   │                              (eigene Platten!)
   │
   └── restic (täglich) ──▶ rclone-crypt ──▶ Cloud       ── Kopie 3 (offsite, verschlüsselt)
                                  │
                     Restore-Test eines Dienstes (monatlich, automatisch)
                                  │
                        Alert-Mail bei jedem Fehler
```

Die beiden Ebenen ergänzen sich: vzdump sichert ganze VMs/Container als Image — perfekt für
"Maschine kaputt, in 10 Minuten zurück". restic sichert die eigentlichen Applikationsdaten
granular und versioniert — perfekt für "eine Datei von vor drei Tagen" und für den Offsite-Weg,
weil nur die Nutzdaten statt ganzer Images übertragen werden.

## 1. Ebene 1: vzdump auf einen separaten Pool

Wichtigster Punkt zuerst: Das Backup-Ziel gehört auf **eigene physische Platten**, nicht auf den
Pool, den es absichern soll. Ein ZFS-Mirror aus zwei Platten reicht im Homelab völlig.
Bei mir ist der Backup-Pool erst seit Ende September 2026 ein Mirror.

In Proxmox unter *Datacenter → Backup* einen Job anlegen — oder direkt als Konfiguration:

```
# /etc/pve/jobs.cfg
vzdump: backup-weekly
    schedule sun 02:00
    all 1
    storage vm-backup
    mode snapshot
    compress zstd
    prune-backups keep-last=4
    notes-template {{guestname}}
```

`all 1` nimmt alle Gäste mit, für eine Auswahl steht dort stattdessen zum Beispiel `vmid 101,102`.
Ohne Auswahl sichert der Job nichts. `mode snapshot` sichert fast ohne Downtime
(Container pausieren kurz), `keep-last=4` hält einen Monat Historie auf VM-Ebene.
Mehr braucht diese Ebene nicht — die Feinarbeit übernimmt restic.

## 2. Ebene 2: restic offsite via rclone-crypt

restic verschlüsselt jedes Backup client-seitig — der Cloud-Anbieter sieht nur Datenmüll.
rclone-crypt legt eine zweite Schicht darüber und verschleiert zusätzlich die **Dateinamen**.

```bash
# rclone: erst das Cloud-Remote, dann ein crypt-Remote darüber
rclone config   # 1) "gdrive" (oder S3, B2, ...)  2) "offsite-crypt" vom Typ crypt

# restic-Repository initialisieren
export RESTIC_PASSWORD_FILE=/root/.restic-pass   # chmod 600, NICHT im Repo!
restic -r rclone:offsite-crypt:backups init
```

Das eigentliche Backup als Skript (`/usr/local/bin/restic-backup.sh`). Im Beispiel liegt die
Compose-Datei in `/opt/app`, und der Dienst heißt `app`. Er steht während der Sicherung kurz still:

```bash
#!/usr/bin/env bash
set -euo pipefail
export RESTIC_REPOSITORY="rclone:offsite-crypt:backups"
export RESTIC_PASSWORD_FILE="/root/.restic-pass"

cd /opt/app
# Datenbankdateien nur im Ruhezustand sichern, sonst kann die Kopie unbrauchbar sein
trap 'docker compose start app' EXIT   # startet den Dienst auch nach einem Fehler wieder
docker compose stop app
restic backup /opt/app/data --tag app
docker compose start app
trap - EXIT
restic forget --keep-daily 7 --keep-weekly 4 --keep-monthly 6 --prune
```

Dazu ein systemd-Timer (täglich, nachts) statt Cron — wegen sauberem Logging und `OnFailure`:

```ini
# /etc/systemd/system/restic-backup.service
[Unit]
Description=restic Offsite-Backup
Wants=network-online.target
After=network-online.target docker.service
OnFailure=backup-alert@%n.service

[Service]
Type=oneshot
# User= setzt HOME, das restic und rclone brauchen
User=root
ExecStart=/usr/local/bin/restic-backup.sh
```

```ini
# /etc/systemd/system/restic-backup.timer
[Unit]
Description=restic Offsite-Backup, täglich

[Timer]
OnCalendar=*-*-* 03:15:00
RandomizedDelaySec=10m
Persistent=true

[Install]
WantedBy=timers.target
```

`Persistent=true` holt einen verpassten Lauf nach, wenn der Rechner nachts aus war. Eingeschaltet
werden die Timer in Abschnitt 4, wenn auch die Alert-Mail steht.

## 3. Restore-Tests automatisieren

Der Teil, den fast alle überspringen — und der einzige, der zählt. Ein monatlicher Timer spielt
das Backup wirklich zurück und prüft die Daten:

```bash
#!/usr/bin/env bash
# /usr/local/bin/restic-restore-test.sh
set -euo pipefail
export RESTIC_REPOSITORY="rclone:offsite-crypt:backups"
export RESTIC_PASSWORD_FILE="/root/.restic-pass"

# 1) Repository-Integrität, inkl. Stichprobe der echten Datenblöcke
restic check --read-data-subset=5%

# 2) Echter Restore in ein Wegwerf-Verzeichnis
TARGET=$(mktemp -d)
trap 'rm -rf "$TARGET"' EXIT
restic restore latest --target "$TARGET"

# 3) Applikations-Check statt nur "Dateien sind da" —
#    z. B. bei SQLite-basierten Diensten (Paket sqlite3):
DB="$TARGET/opt/app/data/db.sqlite3"
# Fehlt die Datei, legt sqlite3 eine leere an und meldet trotzdem "ok"
[ -s "$DB" ] || { echo "Datenbank fehlt im Backup: $DB" >&2; exit 1; }
sqlite3 "$DB" 'PRAGMA integrity_check;' | grep -qx ok
```

Dazu wieder Service und Timer:

```ini
# /etc/systemd/system/restic-restore-test.service
[Unit]
Description=Restore-Test der restic-Sicherung
Wants=network-online.target
# Läuft gerade ein Backup, wartet der Test, bis es fertig ist
After=network-online.target restic-backup.service
OnFailure=backup-alert@%n.service

[Service]
Type=oneshot
User=root
ExecStart=/usr/local/bin/restic-restore-test.sh
```

```ini
# /etc/systemd/system/restic-restore-test.timer
[Unit]
Description=Restore-Test der restic-Sicherung, monatlich

[Timer]
OnCalendar=*-*-01 04:00:00
RandomizedDelaySec=30m
Persistent=true

[Install]
WantedBy=timers.target
```

Schlägt irgendein Schritt fehl, bricht `set -euo pipefail` ab und systemd feuert `OnFailure`.

Der Test deckt nur diesen einen Dienst ab. Jeder weitere braucht seinen eigenen Check, und die
vzdump-Images prüft er gar nicht. Auch bei mir läuft der monatliche Test automatisch nur für den
Passwort-Manager. Alles andere muss man ab und zu von Hand zurückspielen.

## 4. Alerting: Fehler dürfen nicht leise sein

Ein Backup, das seit drei Monaten still fehlschlägt, ist schlimmer als gar keins — man wiegt
sich in Sicherheit. Eine Template-Unit verschickt bei jedem Fehlschlag eine Mail (msmtp als
schlanker Sendmail-Ersatz, eingerichtet in `/etc/msmtprc`):

```ini
# /etc/systemd/system/backup-alert@.service
[Unit]
Description=Alert-Mail bei Backup-Fehler (%i)

[Service]
Type=oneshot
ExecStart=/bin/sh -c 'printf "Subject: [BACKUP-FAIL] %i\n\njournalctl -u %i -n 50:\n%%s\n" \
  "$(journalctl -u %i -n 50 --no-pager)" | msmtp admin@example.com'
```

Das doppelte `%%s` ist Absicht: Ein einzelnes `%s` ersetzt systemd durch die Shell des Benutzers, und
die Mail käme ohne Log an.

Jetzt sind alle Teile da. Erst jeden Schritt einmal von Hand starten, dann die Timer einschalten:

```bash
chmod 700 /usr/local/bin/restic-backup.sh /usr/local/bin/restic-restore-test.sh
systemctl daemon-reload
systemctl start backup-alert@test.service     # kommt die Mail an?
systemctl start restic-backup.service
systemctl start restic-restore-test.service
systemctl enable --now restic-backup.timer restic-restore-test.timer
systemctl list-timers 'restic-*'
```

## 5. Das Konzept gegen die 3-2-1-Regel geprüft

| Regel | Umsetzung |
|---|---|
| **3 Kopien** | Live-Daten + vzdump-Image + restic-Repository |
| **2 Medien** | Daten-Pool und separater Backup-Mirror (eigene Platten) |
| **1 offsite** | restic via rclone-crypt in der Cloud, client-seitig verschlüsselt |
| *Bonus: getestet* | Monatlicher automatischer Restore-Test mit Applikations-Check, nur für den per restic gesicherten Dienst |
| *Bonus: überwacht* | Alert-Mail bei jedem fehlgeschlagenen restic-Backup oder Restore-Test (Fehler bei vzdump meldet Proxmox selbst) |

## Learnings aus dem Betrieb

- **Den Ernstfall zusätzlich von Hand proben.** Im Dezember 2026 habe ich die Wiederherstellung
  allein aus der Offsite-Kopie geprobt: Passwort-Tresor, vier Backup-Repositories, vier
  Datenbanken und ein kompletter Container.
- **Das crypt-Passwort richtig zurückspielen:** In der `rclone.conf` steht es schon verschleiert.
  Wer diesen Wert notiert hat, trägt ihn direkt in die Datei ein. `rclone config` würde ihn ein
  zweites Mal verschleiern, und die Daten ließen sich nicht entschlüsseln.
- **Retention beidseitig denken:** vzdump grob (Wochen), restic fein (Tage bis Monate). Wer
  nur eine Ebene hat, verliert entweder Granularität oder Geschichte.
- **Passwort-Dateien gehören in den Passwort-Manager** (und auf Papier an einen sicheren Ort) —
  ein restic-Repo ohne Passwort ist unwiederbringlich verloren. Das ist Feature, nicht Bug.
- **Offsite heißt: anderes Ausfallrisiko.** Cloud-Speicher mit rclone-crypt ist im Homelab der
  pragmatische Weg — die Daten sind vor dem Anbieter genauso geschützt wie vor dem Blitzschlag
  im eigenen Keller.
