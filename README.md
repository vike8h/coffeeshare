# CoffeeShare

Device-to-device file transfer web app migrated from `https://coffeeshare.pages.dev`.

## Files

| Path | What it does |
|---|---|
| `index.html` | The app: Send, Receive and Recent |
| `about.html`, `faq.html`, `support.html`, `contact.html`, `privacy.html`, `terms.html` | Secondary pages |
| `css/base.css` | Colours for light and dark mode, header, footer and page entrance. Used by every page |
| `css/home.css` | Styles for `index.html` |
| `css/pages.css` | Styles for the secondary pages |
| `js/theme.js` | Light and dark mode button. Loads first so the page never flashes the wrong colours |
| `js/app.js` | Transfers: PeerJS (WebRTC) for Internet, `BroadcastChannel` for tabs on one device |
| `js/recent.js` | Recent transfers list and the Find button. Details stay in the browser, never file data or message text |
| `_headers` | Security headers for Cloudflare Pages |

## Local Preview

This is a static site with no build step. Serve the repository root with any static HTTP server:

```bash
python3 -m http.server 8080
```

## Deploy to Cloudflare Pages

Every push to `main` goes live. Other branches get a preview link.

- **Framework preset:** None
- **Build command:** *(leave empty)*
- **Build output directory:** `.` (root)