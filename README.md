# CoffeeShare

Send files and text straight from one browser to another. No sign up, and files are never uploaded to a server.

Live: https://coffeeshare.pages.dev

## How it works

- **Internet mode:** WebRTC through [PeerJS](https://peerjs.com), using public STUN servers only (no TURN relay, so some strict networks cannot connect).
- **This device mode:** `BroadcastChannel` between two tabs of the same browser. Works offline once the page is open.
- **Recent transfers:** the last 10 entries are kept in `localStorage`. File contents and plain text are held in memory only and are gone when the tab closes.

## Files

| Path | What it is |
| --- | --- |
| `index.html` | Main app |
| `css/home.css`, `js/app.js` | Home page styles and transfer logic |
| `js/recent.js` | Recent transfers list with Open and Copy |
| `js/animations.js` | GSAP animations, used on all pages |
| `css/pages.css` | Styles for the other pages |
| `about.html`, `faq.html`, `support.html`, `contact.html`, `privacy.html`, `terms.html` | Information pages |
| `_headers` | Security headers for Cloudflare Pages |

## Run locally

There is no build step.

```bash
python3 -m http.server 8080
```

## Deploy

Cloudflare Pages is connected to this repository. A push to `main` goes live, and other branches get a preview URL.

Build command and build output directory are both left empty.
