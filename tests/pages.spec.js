const fs = require('fs');
const path = require('path');
const { test, expect } = require('./fixtures');

const ROOT = path.resolve(__dirname, '..');
const pages = fs.readdirSync(ROOT).filter((f) => f.endsWith('.html'));

for (const name of pages) {
  test(`${name} fits every screen and has working links`, async ({ newDevice }) => {
    const page = await newDevice();
    for (const width of [320, 375, 768, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto('/' + name);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `overflow at ${width}px`).toBeLessThanOrEqual(0);
    }
    await expect(page.locator('h1')).toHaveCount(1);

    const targets = await page.$$eval('a[href], link[rel=stylesheet], link[rel=icon], script[src]', (els) =>
      els.map((e) => new URL(e.href || e.src)).filter((u) => u.origin === location.origin).map((u) => u.pathname));
    for (const target of new Set(targets)) {
      expect(fs.existsSync(path.join(ROOT, target)), `${target} exists`).toBe(true);
    }
  });
}

test('theme follows the device, then remembers the choice on every page', async ({ newDevice }) => {
  const page = await newDevice({ colorScheme: 'dark' });
  const html = page.locator('html');
  await page.goto('/');
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('button', { name: 'Switch to light mode' }).click();
  await expect(html).toHaveAttribute('data-theme', 'light');
  await page.goto('/faq.html');
  await expect(html).toHaveAttribute('data-theme', 'light');
});

test('arrow keys move between the main tabs', async ({ newDevice }) => {
  const page = await newDevice();
  await page.goto('/');
  await page.locator('#tab-send').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#tab-recv')).toBeFocused();
  await expect(page.locator('#tab-recv')).toHaveAttribute('aria-selected', 'true');
});
