---
title: AdGuard Home as a Network-Wide DNS Filter
description: Block ads and trackers network-wide, resolve internal domains and redirect hard-coded DNS servers — AdGuard Home as the central resolver in your homelab.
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

> **Note:** IP addresses are example values. Plan a fallback (a second resolver)
> before you switch your whole network to a single DNS server — otherwise, if it fails, it feels
> like half the internet fails with it.

**AdGuard Home** is a self-hosted DNS resolver with filter lists: it blocks ads and trackers for
*all* devices that use it as their DNS server — including the ones you can't install an ad blocker on (smart TV,
console, IoT). This guide shows the setup as the central resolver.

## 1. Installation

Easiest as a container in a lightweight LXC or on a small host:

```yaml
services:
  adguardhome:
    image: adguard/adguardhome
    volumes:
      - ./work:/opt/adguardhome/work
      - ./conf:/opt/adguardhome/conf
    network_mode: host       # most convenient for DNS on port 53
    restart: unless-stopped
```

After starting it, go through the setup wizard at `http://<host>:3000`, create an admin account
and set the upstream DNS (e.g. a DoH/DoT provider of your choice for encrypted upstreams).

## 2. Rolling it out network-wide

There are two ways to make all devices use AdGuard:

- **Via DHCP (recommended):** In your DHCP server (router/OPNsense), set the DNS server for each
  subnet to the AdGuard IP (e.g. `10.0.1.254`). With its next lease, every device automatically
  uses AdGuard.
- **Manually:** Point individual devices directly at the AdGuard IP.

## 3. Resolving internal domains (split DNS)

The big advantage of your own resolver: you can assign internal names. Under *Filters → DNS
rewrites* (or DNS overrides), you resolve e.g. `*.lab.example.com` or individual hostnames to
internal IPs:

```
jellyfin.lab.example.com   →   10.0.10.14
vault.lab.example.com      →   10.0.10.30
```

That way you reach your services internally via meaningful names, while external queries are
resolved outside as usual — that's **split DNS**.

## 4. Redirecting hard-coded DNS servers

Many devices (IoT in particular) come with **hard-coded** DNS servers and ignore your DHCP
settings — and with them, your filters. You catch classic DNS queries over IPv4 on the
firewall (see the [VLAN guide](/en/guides/vlan-zero-trust-opnsense)):

1. **Redirect (DNAT):** transparently redirect port 53 to your AdGuard IP.
2. **Allow:** permit port 53 to the AdGuard IP. This rule has to come **before** the block for
   private networks: the redirect is applied before the filter rules, and AdGuard itself has a
   private address. If the block comes first, no query ever reaches the resolver.
3. **Block:** forbid DNS queries (port 53) to *other* servers. This only kicks in if the redirect
   fails.

That way, classic DNS queries end up at AdGuard even if the device has a different server
configured. Encrypted DNS (DoH, DoT) is not covered: anyone using it in a browser or on a phone gets
past the filter.

## 5. Sensible filter lists

Less is more: a few well-maintained lists block reliably without constantly producing false
positives. Proven choices:

- AdGuard DNS filter (the base)
- A reputable tracker/malware list
- If needed, an allowlist for services that break with overly aggressive lists

> **Tip:** AdGuard's query log is worth its weight in gold when debugging. If a service doesn't
> work, you immediately see which domain was blocked — and can allow it specifically.

## Conclusion

AdGuard Home is one of the most rewarding homelab projects: set up in half an hour, noticeable
right away (fewer ads, even on devices without an ad blocker) and the foundation for clean split DNS. Combined with
the redirect on the firewall, the filter also covers devices with a hard-coded DNS server.
Encrypted DNS stays out of reach.
