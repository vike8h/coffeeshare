const { test, expect } = require('./fixtures');

// Text and controls must stay readable in both modes. Numbers are the WCAG AA limits.
const PAIRS = [
  ...['ink', 'body-c', 'mute', 'link-deep'].flatMap((text) =>
    ['canvas', 'canvas-elevated', 'hairline-soft', 'well', 'link-soft'].map((bg) => [text, bg, 4.5])),
  ['ink', 'raised', 4.5], ['body-c', 'raised', 4.5], ['link-deep', 'raised', 4.5],
  ['on-primary', 'link', 4.5], ['on-primary', 'link-deep', 4.5],
  ['error', 'canvas-elevated', 4.5], ['error', 'raised', 4.5], ['on-primary', 'error', 4.5],
  ['control-border', 'canvas-elevated', 3],
  ...['link', 'success', 'error'].map((dot) => [dot, 'hairline-soft', 3]),
];

for (const colorScheme of ['light', 'dark']) {
  test(`${colorScheme} colours have enough contrast`, async ({ newDevice }) => {
    const page = await newDevice({ colorScheme });
    await page.goto('/');
    const tokens = await page.evaluate((names) => {
      const style = getComputedStyle(document.documentElement);
      return Object.fromEntries(names.map((n) => [n, style.getPropertyValue('--' + n).trim()]));
    }, [...new Set(PAIRS.flatMap(([a, b]) => [a, b]))]);

    const luminance = (hex) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
        .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const low = PAIRS.map(([a, b, min]) => {
      const [hi, lo] = [luminance(tokens[a]), luminance(tokens[b])].sort((x, y) => y - x);
      return { pair: `${a} on ${b}`, ratio: +((hi + 0.05) / (lo + 0.05)).toFixed(2), min };
    }).filter(({ ratio, min }) => !(ratio >= min));
    expect(low).toEqual([]);
  });
}

test('a finished transfer turns green in both modes of sending', async ({ newDevice }) => {
  const page = await newDevice();
  await page.goto('/');
  const color = (dot) => page.locator(dot).evaluate((e) => getComputedStyle(e).backgroundColor);
  await page.evaluate(() => {
    showStatus('send-status', 'ok', '');
    showStatus('local-send-status', 'local-ok', '');
  });
  await expect.poll(async () => (await color('#send-dot')) === (await color('#local-send-dot'))).toBe(true);
});

test('no button falls back to the border of the browser', async ({ newDevice }) => {
  const page = await newDevice();
  for (const url of ['/', '/support.html', '/contact.html']) {
    await page.goto(url);
    const bad = await page.evaluate(() => {
      // Recent rows are built by script, so add one of their buttons by hand.
      if (location.pathname === '/') document.body.appendChild(document.createElement('button')).className = 'btn-find';
      return [...document.querySelectorAll('button')]
        .filter((b) => getComputedStyle(b).borderTopStyle === 'outset')
        .map((b) => b.className || b.id);
    });
    expect(bad, url).toEqual([]);
  }
});
