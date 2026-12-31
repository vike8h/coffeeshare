# CoffeeShare

[![Tests](https://github.com/vike8h/coffeeshare/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/vike8h/coffeeshare/actions/workflows/test.yml)

Send files, text and links straight from your browser to someone else's. No account, no upload, no file storage.

**[Open CoffeeShare](https://coffeeshare.pages.dev)**

<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/send-dark.png">
    <img src="docs/send-light.png" width="49%" alt="Send screen with a Choose files button">
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/recent-dark.png">
    <img src="docs/recent-light.png" width="49%" alt="Recent transfers list with Find buttons">
  </picture>
</p>

## Features

- **Direct transfer.** Files go from browser to browser over WebRTC, which encrypts them on the way.
- **Link or QR code.** Send from your screen, or scan the code on the receiving screen to push files to it.
- **Files, text and links.** Send many files at once and save them all as one zip.
- **Recent transfers.** A list kept only in your browser. In Chrome and Edge on a computer, Find opens the folder of a file.
- **Light and dark mode.** Follows your device until you choose.
- **Accessible.** Works with a keyboard and on small screens, and respects reduced motion.

## How it works

1. The sender picks a file and shares a link or QR code.
2. The receiver opens it and presses Connect. A public [PeerJS](https://peerjs.com) server helps the two browsers find each other.
3. The file moves directly between the browsers. The PeerJS server never sees it.

**Local WiFi** mode skips the network and sends between two tabs of the same browser on one device.

### Limits

- Both tabs must stay open until the transfer ends.
- There is no relay server, so some strict company or mobile networks block the connection.
- The receiver holds the file in memory until it is saved, so very large files need a lot of memory.

## Run it yourself

There is no build step. Serve the folder with any static server:

```bash
git clone https://github.com/vike8h/coffeeshare.git
cd coffeeshare
python3 -m http.server 8080
```

Then open `http://localhost:8080`.

## Project layout

| Path | What it does |
|---|---|
| `index.html` | The app: Send, Receive and Recent |
| Other `.html` files | About, FAQ, Support, Contact, Privacy, Terms |
| `css/base.css` | Colours for both modes, and parts every page shares |
| `css/home.css`, `css/pages.css` | Styles for the app and for the other pages |
| `js/app.js` | Transfers |
| `js/recent.js` | Recent transfers list and Find |
| `js/motion.js` | Small motions and gestures: swipe, hold, burst |
| `js/theme.js` | Light and dark mode |
| `tests/` | Browser tests. The site does not need them to run |

## Tests

Tests send real files between real browsers. They run on every pull request. See [CONTRIBUTING.md](CONTRIBUTING.md) to run them.

## Deploy

Cloudflare Pages publishes every push to `main`. Other branches get a preview link. Settings: no framework, empty build command, output directory `.`

## Help and support

- Found a bug or have an idea? [Open an issue](https://github.com/vike8h/coffeeshare/issues/new/choose).
- Found a security problem? Read [SECURITY.md](SECURITY.md).
- Like it? [Buy me a coffee](https://buymeacoffee.com/vike8h).

## License

[MIT](LICENSE)
