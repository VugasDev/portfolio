---
name: "Firewall with network segmentation"
description: "Default-deny segmentation with OPNsense: VLAN-isolated zones, explicit allow rules and documented inter-VLAN flows."
details: "Default deny for IPv4 on OPNsense: each VLAN sees only what is explicitly allowed. The IoT network only reaches a few explicitly allowed services in the server network, and guests only see the internet. Since December 2026, the separation also applies over IPv6. The firewall redirects classic DNS queries over IPv4 to my own resolver. Every rule is documented rather than implicit."
tags:
  - "opnsense"
  - "firewall"
  - "vlan"
  - "security"
status: "aktiv"
---

