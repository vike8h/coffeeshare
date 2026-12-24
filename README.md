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
- `pages.css` — Shared Vercel Geist stylesheet for the six secondary pages

## Local Preview

This is a static site with no build step. Serve the repository root with any static HTTP server:

```bash
python3 -m http.server 8080
```

## Deploy to Cloudflare Pages

- **Framework preset:** None
- **Build command:** *(leave empty)*
- **Build output directory:** `.` (root)