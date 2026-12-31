# CoffeeShare

Device-to-device file transfer web app migrated from `https://coffeeshare.pages.dev`.

## Pages

- `index.html` — Main CoffeeShare app (PeerJS WebRTC Internet transfer + same-device `BroadcastChannel` local transfer + QR code sharing)
- `about.html` — About page
- `faq.html` — Frequently asked questions
- `support.html` — Support page
- `contact.html` — Contact page
- `privacy.html` — Privacy policy
- `terms.html` — Terms of service
- `pages.css`: styles for the six secondary pages
- `theme.css`: colours for light and dark mode, plus shared parts, used by every page
- `theme.js`: light and dark mode button. Follows the device setting until the visitor picks a mode
- `recent.js`: Recent transfers screen. Keeps the last 100 transfer details in `localStorage`, never file data or message text

## Local Preview

This is a static site with no build step. Serve the repository root with any static HTTP server:

```bash
python3 -m http.server 8080
```

## Deploy to Cloudflare Pages

- **Framework preset:** None
- **Build command:** *(leave empty)*
- **Build output directory:** `.` (root)