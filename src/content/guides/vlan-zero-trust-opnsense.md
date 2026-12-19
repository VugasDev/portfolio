---
title: VLAN-Segmentierung und Default-Deny mit OPNsense
description: Vom flachen Netz zu segmentierten VLANs mit Default-Deny-Firewall — Interfaces, Regeln, DNS-Umleitung und Reverse-Proxy-Routing auf OPNsense.
date: 2026-06-03
difficulty: Fortgeschritten
tags:
  - opnsense
  - vlan
  - firewall
  - networking
  - security
series: ''
order: null
draft: false
---

> **Hinweis:** Alle IP-Adressen und VLAN-IDs in diesem Guide sind Beispielwerte. Passe sie an dein
> eigenes Netz an und sperre dich beim Umstellen nicht selbst aus — halte dir immer einen
> Konsolen-/Out-of-Band-Zugang offen.

Ein flaches Netz, in dem der Smart-TV im selben Segment liegt wie der Hypervisor, ist bequem — und
ein Sicherheitsproblem. Dieser Guide zeigt, wie du dein Netz auf **OPNsense** in VLANs zerlegst und
schrittweise auf **Default-Deny** umstellst.

## Zielbild

| VLAN | Name   | Subnetz (Beispiel) | Zweck                          |
|------|--------|--------------------|--------------------------------|
| 1    | MGMT   | 10.0.1.0/24        | Firewall, Switch, Hypervisor   |
| 10   | SRV    | 10.0.10.0/24       | Server & VMs                   |
| 20   | CLIENT | 10.0.20.0/24       | Arbeits-PCs                    |
| 30   | IOT    | 10.0.30.0/24       | Smart-Home, untrusted          |
| 40   | GUEST  | 10.0.40.0/24       | Gäste, vollständig isoliert    |

## 1. VLAN-Interfaces anlegen

Unter *Interfaces → Devices → VLAN* legst du pro Segment ein VLAN auf deinem physischen
LAN-Interface (z. B. `igb0`) an — die VLAN-ID ist das Tag, das auf dem Switch-Trunk verwendet wird.
Danach unter *Interfaces → Assignments* jedes VLAN als eigenes Interface zuweisen (opt1, opt2 …),
aktivieren und ihm eine statische Gateway-IP geben (z. B. `10.0.10.1` für SRV).

Auf dem Switch gehört der Uplink zur OPNsense als **Trunk** (alle VLANs tagged), die Zugangsports
als Access-Ports im jeweiligen VLAN, und der Hypervisor-Port als Trunk, damit VMs ihr Tag bekommen.

## 2. DHCP pro VLAN

Pro Interface einen eigenen DHCP-Bereich (*Services → Kea DHCP*). Wichtig: den DHCP-Server des alten
Provider-Routers **abschalten**, sonst vergeben zwei Server parallel Leases und du jagst
sporadischen Doppel-IPs hinterher.

## 3. Default-Deny als Fundament

Der entscheidende Schritt: OPNsense erlaubt per Default auf einem frischen Interface erstmal
*nichts*. Genau das willst du. Statt einer „LAN → any"-Allow-Regel baust du **explizite** Regeln
für genau die Flows, die nötig sind. Faustregel pro VLAN, in dieser Reihenfolge:

1. **DNS erlauben** → nur zum DNS-Server (siehe unten)
2. **Nötige Inter-VLAN-Services** → explizit (z. B. CLIENT → SRV:443)
3. **RFC1918 blocken** → Rest-Verkehr in andere private Netze verbieten
4. **Internet erlauben** → Ziel „!RFC1918" bzw. nur 80/443 für untrusted VLANs

```
# Beispiel-Reihenfolge der Regeln auf dem CLIENT-Interface (opt2):
PASS   CLIENT-net → DNS-Server:53           (udp/tcp)
PASS   CLIENT-net → SRV-Server:443          (tcp)      # nur was gebraucht wird
BLOCK  CLIENT-net → RFC1918                            # keine anderen Segmente
PASS   CLIENT-net → !RFC1918                           # Internet
```

IOT und GUEST bekommen **kein** Inter-VLAN-Allow — nur DNS und (für IOT) eng begrenztes Internet.
GUEST sieht ausschließlich das Internet, sonst nichts.

Alle Regeln in diesem Guide gelten für IPv4. Hat dein Netz auch IPv6, brauchst du dafür eigene
Regeln, denn eine Sperre für RFC1918-Adressen greift dort nicht.

## 4. DNS auf den eigenen Resolver umleiten

Geräte — besonders IoT — bringen gern hartcodierte DNS-Server (8.8.8.8 &amp; Co.) mit und umgehen so
deine Filterung. Für klassisches DNS (Port 53) fängt das eine Umleitung ab:

```
NAT    VLAN-net → any : 53  ⇒  DNS-Server    # Port-Forward (DNAT), greift vor den Filterregeln
PASS   VLAN-net → DNS-Server : 53            # muss vor der RFC1918-Sperre stehen
BLOCK  VLAN-net → RFC1918
BLOCK  VLAN-net → !DNS-Server : 53           # vor der Internet-Regel, nur falls die Umleitung ausfällt
```

Der Schutz ist die Umleitung (eine Port-Weiterleitung): Sie biegt hartcodierte Anfragen transparent
auf deinen eigenen Resolver um. Die Sperre für fremde DNS-Server dahinter greift nur, falls die
Umleitung ausfällt.

Achte auf die Reihenfolge: Wenn die Filterregeln an der Reihe sind, steht als Ziel schon dein
Resolver im Paket, und der hat eine private Adresse. Steht die RFC1918-Sperre vor der DNS-Erlaubnis,
verwirft die Firewall die umgeleiteten Anfragen.

Verschlüsseltes DNS (DoH, DoT) erfasst das nicht. Ein Gerät, das es nutzt, kommt weiter an deinem
Filter vorbei.

## 5. Zentrales Routing über einen Reverse-Proxy

Statt jedem Dienst einzeln Inter-VLAN-Löcher zu bohren, erlaubst du den VLANs nur den Zugriff auf
**einen** Reverse-Proxy (Port 443) im Server-Netz. Der Proxy terminiert TLS und routet intern weiter.
Das reduziert die Firewall-Regeln drastisch und gibt dir einen einzigen, sauberen Ein- und Ausgang
für Web-Dienste.

```
PASS   VLAN-net → ReverseProxy:443   (tcp)   # nicht für IOT und GUEST
```

## 6. Sicher umstellen, ohne sich auszusperren

- Arbeite über einen **Konsolen-Zugang** (oder ein Interface, das du nicht gerade umkonfigurierst).
- Sichere vorher die Konfiguration und halte den Konsolenzugang bereit: Über das Konsolenmenü lässt
  sich eine frühere Konfiguration zurückspielen. Auf ein automatisches Zurücksetzen verlasse ich mich
  nicht, in meiner OPNsense 26.7 gibt es das für Filterregeln nicht mehr.
- Stelle **ein** VLAN nach dem anderen auf Default-Deny um und teste jeden Flow bewusst.
- Führe ein kurzes Logbuch: jede Allow-Regel mit einer Notiz, *warum* es sie gibt. Dein zukünftiges
  Ich wird es dir danken.

## Fazit

Default-Deny im Homelab ist kein Schalter, sondern eine Haltung: Jede Verbindung ist verboten, bis du
sie bewusst erlaubst. Mit sauberen VLANs, umgeleitetem DNS und einem zentralen Reverse-Proxy bekommst
du ein Netz, das man dokumentieren, prüfen und ruhigen Gewissens ans Internet hängen kann.
