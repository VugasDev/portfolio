---
title: VLAN segmentation and default deny with OPNsense
description: From a flat network to segmented VLANs with a default-deny firewall — interfaces, rules, DNS redirection and reverse proxy routing on OPNsense.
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

> **Note:** All IP addresses and VLAN IDs in this guide are example values. Adapt them to your
> own network and don't lock yourself out while switching over — always keep console or
> out-of-band access available.

A flat network in which the smart TV sits in the same segment as the hypervisor is convenient —
and a security problem. This guide shows how to split your network into VLANs on **OPNsense** and
move step by step to **default deny**.

## Target picture

| VLAN | Name   | Subnet (example)   | Purpose                        |
|------|--------|--------------------|--------------------------------|
| 1    | MGMT   | 10.0.1.0/24        | Firewall, switch, hypervisor   |
| 10   | SRV    | 10.0.10.0/24       | Servers & VMs                  |
| 20   | CLIENT | 10.0.20.0/24       | Work PCs                       |
| 30   | IOT    | 10.0.30.0/24       | Smart home, untrusted          |
| 40   | GUEST  | 10.0.40.0/24       | Guests, fully isolated         |

## 1. Creating VLAN interfaces

Under *Interfaces → Devices → VLAN*, create one VLAN per segment on your physical LAN
interface (e.g. `igb0`) — the VLAN ID is the tag used on the switch trunk. Then, under
*Interfaces → Assignments*, assign each VLAN as its own interface (opt1, opt2 …), enable it and
give it a static gateway IP (e.g. `10.0.10.1` for SRV).

On the switch, the uplink to OPNsense is a **trunk** (all VLANs tagged), the access ports are
access ports in their respective VLAN, and the hypervisor port is a trunk so VMs get their tag.

## 2. DHCP per VLAN

A separate DHCP range per interface (*Services → Kea DHCP*). Important: **turn off** the DHCP
server on the old ISP router, otherwise two servers hand out leases in parallel and you end up
chasing sporadic duplicate IPs.

## 3. Default deny as the foundation

The decisive step: by default, OPNsense allows *nothing* on a fresh interface. That's exactly
what you want. Instead of a "LAN → any" allow rule, you build **explicit** rules for exactly the
flows that are needed. Rule of thumb per VLAN, in this order:

1. **Allow DNS** → only to the DNS server (see below)
2. **Required inter-VLAN services** → explicitly (e.g. CLIENT → SRV:443)
3. **Block RFC1918** → forbid the remaining traffic to other private networks
4. **Allow internet** → destination "!RFC1918", or only 80/443 for untrusted VLANs

```
# Example rule order on the CLIENT interface (opt2):
PASS   CLIENT-net → DNS-server:53           (udp/tcp)
PASS   CLIENT-net → SRV-server:443          (tcp)      # only what's needed
BLOCK  CLIENT-net → RFC1918                            # no other segments
PASS   CLIENT-net → !RFC1918                           # internet
```

IOT and GUEST get **no** inter-VLAN allow — only DNS and (for IOT) tightly limited internet.
GUEST sees only the internet, nothing else.

All rules in this guide apply to IPv4. If your network also has IPv6, it needs its own rules, because
a block for RFC1918 addresses has no effect there.

## 4. Redirecting DNS to your own resolver

Devices — IoT in particular — like to bring hard-coded DNS servers (8.8.8.8 &amp; co.) and bypass
your filtering that way. For classic DNS (port 53), a redirect catches this:

```
NAT    VLAN-net → any : 53  ⇒  DNS-server    # port forward (DNAT), applied before the filter rules
PASS   VLAN-net → DNS-server : 53            # has to come before the RFC1918 block
BLOCK  VLAN-net → RFC1918
BLOCK  VLAN-net → !DNS-server : 53           # before the internet rule, only in case the redirect fails
```

The protection is the redirect (a port forward): it transparently sends hard-coded queries to your
own resolver. The block for foreign DNS servers behind it only kicks in if the redirect fails.

Mind the order: by the time the filter rules are evaluated, the packet's destination is already your
resolver, and that has a private address. If the RFC1918 block comes before the DNS allow rule, the
firewall drops the redirected queries.

Encrypted DNS (DoH, DoT) is not covered. A device that uses it still gets past your filter.

## 5. Central routing via a reverse proxy

Instead of drilling inter-VLAN holes for each service individually, you only allow the VLANs to
access **one** reverse proxy (port 443) in the server network. The proxy terminates TLS and routes
internally. That drastically reduces the number of firewall rules and gives you a single, clean
entry and exit point for web services.

```
PASS   VLAN-net → ReverseProxy:443   (tcp)   # not for IOT and GUEST
```

## 6. Switching over safely without locking yourself out

- Work via **console access** (or an interface you aren't currently reconfiguring).
- Back up the configuration first and keep console access ready: the console menu lets you restore an
  earlier configuration. I don't rely on an automatic revert, because my OPNsense 26.7 no longer
  offers one for filter rules.
- Switch **one** VLAN at a time to default deny and test each flow deliberately.
- Keep a short log: every allow rule with a note on *why* it exists. Your future self will thank
  you.

## Conclusion

Default deny in the homelab isn't a switch, it's a mindset: every connection is forbidden until you
deliberately allow it. With clean VLANs, redirected DNS and a central reverse proxy, you get a
network you can document, audit and connect to the internet with a clear conscience.
