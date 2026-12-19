---
title: AdGuard Home als netzweiter DNS-Filter
description: Werbung und Tracker netzweit blocken, interne Domains auflösen und hartcodierte DNS-Server umleiten — AdGuard Home als zentraler Resolver im Homelab.
date: 2026-06-03
difficulty: Einsteiger
tags:
  - dns
  - adguard
  - network
  - self-hosting
series: ''
order: null
draft: false
---

> **Hinweis:** IP-Adressen sind Beispielwerte. Plane einen Fallback ein (einen zweiten
> Resolver), bevor du dein ganzes Netz auf einen einzigen DNS-Server umstellst — fällt der aus,
> fällt sonst das halbe Internet gefühlt mit aus.

**AdGuard Home** ist ein selbst gehosteter DNS-Resolver mit Filterlisten: Er blockt Werbung und
Tracker für *alle* Geräte, die ihn als DNS-Server nutzen — auch die, auf denen man keinen Adblocker installieren kann
(Smart-TV, Konsole, IoT). Dieser Guide zeigt das Setup als zentraler Resolver.

## 1. Installation

Am einfachsten als Container in einem leichten LXC oder auf einem kleinen Host:

```yaml
services:
  adguardhome:
    image: adguard/adguardhome
    volumes:
      - ./work:/opt/adguardhome/work
      - ./conf:/opt/adguardhome/conf
    network_mode: host       # für DNS auf Port 53 am bequemsten
    restart: unless-stopped
```

Nach dem Start unter `http://<host>:3000` durch den Einrichtungs-Assistenten gehen, Admin-Account
anlegen, Upstream-DNS setzen (z. B. ein DoH/DoT-Anbieter deiner Wahl für verschlüsselte Upstreams).

## 2. Netzweit ausrollen

Damit alle Geräte AdGuard nutzen, gibt es zwei Wege:

- **Per DHCP (empfohlen):** In deinem DHCP-Server (Router/OPNsense) den DNS-Server pro Subnetz auf
  die AdGuard-IP setzen (z. B. `10.0.1.254`). Beim nächsten Lease nutzt jedes Gerät automatisch
  AdGuard.
- **Manuell:** Einzelne Geräte direkt auf die AdGuard-IP zeigen lassen.

## 3. Interne Domains auflösen (Split-DNS)

Der große Vorteil eines eigenen Resolvers: Du kannst interne Namen vergeben. Über *Filters → DNS
rewrites* (oder DNS-Overrides) löst du z. B. `*.lab.example.com` oder einzelne Hostnamen auf interne
IPs auf:

```
jellyfin.lab.example.com   →   10.0.10.14
vault.lab.example.com      →   10.0.10.30
```

So erreichst du deine Dienste intern über sprechende Namen, während externe Anfragen ganz normal
nach draußen aufgelöst werden — das ist **Split-DNS**.

## 4. Hartcodierte DNS-Server umleiten

Viele Geräte (vor allem IoT) bringen **hartcodierte** DNS-Server mit und ignorieren deine
DHCP-Vorgabe — und damit deine Filter. Klassische DNS-Anfragen über IPv4 fängst du auf der Firewall ab (siehe den
[VLAN-Guide](/guides/vlan-zero-trust-opnsense)):

1. **Redirect (DNAT):** Port 53 transparent auf deine AdGuard-IP umbiegen.
2. **Erlaubnis:** Port 53 zur AdGuard-IP erlauben. Diese Regel muss **vor** der Sperre für private
   Netze stehen: Die Umleitung greift vor den Filterregeln, und AdGuard hat selbst eine private
   Adresse. Steht die Sperre davor, kommt beim Resolver keine Anfrage an.
3. **Block:** DNS-Anfragen (Port 53) an *fremde* Server verbieten. Das greift nur, falls die
   Umleitung ausfällt.

Damit landen klassische DNS-Anfragen bei AdGuard, auch wenn im Gerät ein anderer Server eingetragen
ist. Verschlüsseltes DNS (DoH, DoT) erfasst das nicht: Wer es im Browser oder auf dem Handy nutzt,
kommt am Filter vorbei.

## 5. Sinnvolle Filterlisten

Weniger ist mehr: Ein paar gepflegte Listen blocken zuverlässig, ohne ständig falsch-positive
Treffer zu produzieren. Bewährt:

- AdGuard DNS filter (Basis)
- Eine seriöse Tracker-/Malware-Liste
- Bei Bedarf eine Whitelist für Dienste, die durch zu aggressive Listen brechen

> **Tipp:** Das Query-Log in AdGuard ist Gold wert beim Debuggen. Wenn ein Dienst nicht
> funktioniert, siehst du dort sofort, welche Domain geblockt wurde — und kannst sie gezielt
> freigeben.

## Fazit

AdGuard Home ist eines der dankbarsten Homelab-Projekte: in einer halben Stunde aufgesetzt, sofort
spürbar (weniger Werbung, auch auf Geräten ohne Adblocker) und die Grundlage für sauberes Split-DNS. In Kombination
mit der Umleitung auf der Firewall erfasst der Filter auch Geräte mit hartcodiertem DNS-Server.
Verschlüsseltes DNS bleibt außen vor.
