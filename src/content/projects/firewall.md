---
name: "Firewall mit Netztrennung"
description: "Default-Deny-Segmentierung über OPNsense: VLAN-isolierte Zonen, explizite Allow-Regeln und dokumentierte Inter-VLAN-Flows."
details: "Default-Deny für IPv4 auf OPNsense: Jedes VLAN sieht nur, was explizit erlaubt ist. Das IoT-Netz erreicht im Server-Netz nur einzelne freigegebene Dienste, Gäste sehen nur das Internet. Seit Dezember 2026 gilt die Trennung auch über IPv6. Klassische DNS-Anfragen über IPv4 leitet die Firewall auf den eigenen Resolver um. Jede Regel ist dokumentiert statt implizit."
tags:
  - "opnsense"
  - "firewall"
  - "vlan"
  - "security"
status: "aktiv"
---
