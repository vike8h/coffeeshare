# Contributing

Thanks for helping. Small, focused pull requests are easiest to review.

## Set up

The site is plain HTML, CSS and JavaScript. There is no build step.

```bash
python3 -m http.server 8080   # then open http://localhost:8080
```

## Run the tests

The tests start real browsers and send real files between them on your own computer. You need Node 22 or newer.

```bash
cd tests
npm install
npx playwright install chromium
npm test
```

If you change how the app looks, rebuild the README images: run `node server.js` in one terminal and `npm run screenshots` in another.

## Guidelines

- Keep the app free of build tools and trackers.
- Never save file contents or message text. If you save anything new, update `privacy.html`.
- Use the colours in `css/base.css`, so light and dark mode both work.
- Everything must work with a keyboard and on a 320px wide screen.
- Write short, plain text for buttons and messages.
