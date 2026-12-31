// Rebuilds the README images in docs/. Run "node server.js" in another terminal first.
const { chromium } = require('@playwright/test');
const path = require('path');
const { prepare } = require('./fixtures');

(async () => {
  const browser = await chromium.launch();
  for (const colorScheme of ['light', 'dark']) {
    const context = await browser.newContext({ baseURL: 'http://127.0.0.1:8090', colorScheme, reducedMotion: 'reduce', viewport: { width: 720, height: 900 }, deviceScaleFactor: 2 });
    await prepare(context);
    await context.unroute(/fonts\.(googleapis|gstatic)\.com/);
    await context.addInitScript(() => {
      const item = (id, dir, kind, name, size, mode, ok = true) => ({ id, at: Date.now() - 6e4 * id, dir, kind, name, size, mode, ok });
      localStorage.setItem('coffeeshare-recent', JSON.stringify([
        item(1, 'sent', 'file', 'holiday-video.mp4', 214e6, 'inet'),
        item(2, 'received', 'file', 'project-notes.pdf', 1.8e6, 'inet'),
        item(3, 'sent', 'link', '', 34, 'inet'),
        item(4, 'received', 'file', 'photos.zip', 86e6, 'local'),
      ]));
      localStorage.setItem('coffeeshare-recent-seen', String(Date.now()));
    });
    const page = await context.newPage();
    for (const [name, url, ready] of [['send', '/', 'Your ID is ready'], ['recent', '/#recent', 'holiday-video']]) {
      await page.goto('about:blank');
      await page.goto(url);
      await page.getByText(ready).first().waitFor();
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: path.join(__dirname, '..', 'docs', `${name}-${colorScheme}.png`) });
    }
    await context.close();
  }
  await browser.close();
})();
