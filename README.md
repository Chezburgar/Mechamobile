# 🦎 Mecha Chameleon — 3D Mobile Online Battle

A touch-first, 3D, peer-to-peer duel game. Pilot an armored mecha chameleon in a
neon arena: stalk your rival, fire your grappling **tongue-strike**, and slip
into **camouflage** to shrug off damage. Built to run in any modern mobile or
desktop browser — no app install, no game server.

![Mecha Chameleon](https://img.shields.io/badge/3D-Three.js-43e08a) ![WebRTC](https://img.shields.io/badge/multiplayer-WebRTC%20P2P-ffcf4a)

## Features

- **Real 3D** — rendered with [Three.js](https://threejs.org) (vendored locally,
  no CDN needed at runtime). Procedurally-built mecha chameleon: segmented armor,
  independent turret-eyes that track the rival, a curling tail, articulated legs,
  and a stretchable tongue.
- **Mobile-first controls** — on-screen virtual joystick + tongue / camo / jump
  buttons, with safe-area insets for notched phones. Falls back to WASD / arrows /
  `space` / `F` / `C` on desktop.
- **Online 1v1 over WebRTC** — direct peer-to-peer `RTCDataChannel`, no signaling
  server required. Players exchange one compact invite/answer code (copy-paste or
  share it however you like).
- **Metered TURN relay** — NAT traversal uses the configured
  [Metered](https://www.metered.ca) TURN server so players connect across
  different networks, with a public STUN fallback for same-LAN play.
- **Solo training** — practice against a simple chasing/strafing AI dummy.

## Gameplay

| Action | Touch | Keyboard |
| --- | --- | --- |
| Move | Left joystick | `W A S D` / arrows |
| Tongue-strike (`➤`) | Right button | `F` |
| Camouflage (`◐`) | Left action button | `C` |
| Jump (`⤒`) | Top button | `Space` |

- **Tongue-strike** damages the rival if they're roughly in front of you and
  within range. It has a short cooldown (shown as an arc on the button).
- **Camouflage** turns your mecha semi-transparent and cuts incoming damage to
  ~35% while active — but it's a toggle, so use it tactically.
- First to drop the opponent's health to zero wins the round; the match
  auto-rematches after a short pause (tap the result banner to rematch early).

## How to play online

1. One player taps **HOST A DUEL** and shares the generated **invite code**.
2. The other taps **JOIN A DUEL**, pastes the invite, and sends back the
   generated **answer code**.
3. The host pastes the answer and taps **Connect** — both drop into the arena.

Codes are tiny base64 blobs; send them over any chat app.

## Running it

It's a fully static site — just serve the folder over HTTP (ES modules require a
web server; opening `index.html` via `file://` won't work):

```bash
# any static server works, e.g.
python3 -m http.server 8080
# then open http://localhost:8080 on your phone or desktop
```

For real cross-network play, host it anywhere that serves static files over
**HTTPS** (GitHub Pages, Netlify, Vercel, Cloudflare Pages, …). HTTPS is required
by browsers for WebRTC on non-localhost origins.

## Project layout

```
index.html            # shell, HUD, lobby, import map -> vendored three.js
styles.css            # mobile-first responsive UI + touch controls
vendor/three.module.js# Three.js r160 (vendored so there's no runtime CDN)
src/
  main.js             # boots the game, wires the lobby & HUD
  game.js             # 3D arena, game loop, combat, peer state-sync
  chameleon.js        # procedural mecha-chameleon model + animation
  controls.js         # virtual joystick + buttons + keyboard fallback
  network.js          # WebRTC peer, TURN fetch, manual copy/paste signaling
```

## Netcode

Each peer is **authoritative over its own chameleon**. Every frame a player
broadcasts its transform + status (~20 Hz). When your tongue-strike lands near
the rival's broadcast position you send a `hit`; the rival applies the damage to
*itself* (reduced while camouflaged) and broadcasts its new health. Because each
health value has a single owner, the two clients can't desync.

## Configuration

The Metered TURN credentials are fetched at connect time in
[`src/network.js`](src/network.js). Swap in your own Metered API key there if you
want to use a different account.
