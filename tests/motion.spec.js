const { test, expect, file } = require('./fixtures');

const moving = { reducedMotion: 'no-preference' };

async function openRecent(newDevice, options = moving) {
  const page = await newDevice(options);
  await page.addInitScript(() => {
    if (localStorage.getItem('coffeeshare-recent')) return;
    const item = (id, name) => ({ id, at: Date.now(), dir: 'sent', name, kind: 'file', size: 2048, mode: 'inet', ok: true });
    localStorage.setItem('coffeeshare-recent', JSON.stringify(['a', 'b', 'c', 'd'].map((n) => item(n, n + '.pdf'))));
  });
  await page.goto('/#recent');
  await expect(page.locator('.recent-item')).toHaveCount(4);
  await page.waitForTimeout(900); // page entrance
  return page;
}

test('theme button works while the colours are still moving', async ({ newDevice }) => {
  const page = await newDevice({ ...moving, colorScheme: 'light' });
  await page.goto('/');
  const html = page.locator('html');
  await page.locator('#theme-toggle').click();
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await expect(html).not.toHaveClass(/theme-switching/);
  // Two quick clicks must end where they started.
  await page.evaluate(() => { const b = document.getElementById('theme-toggle'); b.click(); b.click(); });
  await expect(html).not.toHaveClass(/theme-switching/);
  await expect(html).toHaveAttribute('data-theme', 'dark');
});

test('Clear all needs a hold with a pointer, but not with the keyboard', async ({ newDevice }) => {
  const page = await openRecent(newDevice);
  const clear = page.locator('#recent-clear');
  await clear.click();
  await expect(clear).toHaveText('Hold to clear');
  await expect(page.locator('.recent-item')).toHaveCount(4);
  await clear.click({ delay: 1000 });
  await expect(page.getByText('No transfers yet')).toBeVisible();
  await page.locator('#recent-undo').click();
  await expect(page.locator('.recent-item')).toHaveCount(4);
  await clear.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.recent-item')).toHaveCount(0);
});

for (const reducedMotion of ['no-preference', 'reduce']) {
  test(`swipe left removes a row, other swipes do not (motion: ${reducedMotion})`, async ({ newDevice }) => {
    const page = await openRecent(newDevice, { reducedMotion, hasTouch: true, isMobile: true, viewport: { width: 375, height: 800 } });
    const cdp = await page.context().newCDPSession(page);
    const swipe = async (row, dx) => {
      const box = await row.boundingBox();
      const at = (x) => [{ x: box.x + box.width / 2 + x, y: box.y + box.height / 2 }];
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(0) });
      for (let i = 1; i <= 8; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at((dx * i) / 8) });
      const pulled = await row.locator('.recent-row').evaluate((e) => new DOMMatrix(getComputedStyle(e).transform).m41);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      return pulled;
    };
    const rows = page.locator('.recent-item');
    const stretch = await swipe(rows.first(), 120);
    expect(stretch).toBeGreaterThan(5);
    expect(stretch).toBeLessThan(40); // it resists
    await swipe(rows.first(), -50);
    await expect(rows.first()).not.toHaveClass(/swiping/);
    await expect(rows).toHaveCount(4);
    await swipe(rows.first(), -140);
    await expect(rows).toHaveText([/b\.pdf/, /c\.pdf/, /d\.pdf/]);
    await page.locator('#recent-undo').click();
    await expect(rows).toHaveCount(4);
  });
}

test('selected rows stack up in a floating bar and are removed together', async ({ newDevice }) => {
  const page = await openRecent(newDevice);
  const bar = page.locator('#recent-bar');
  await page.setViewportSize({ width: 320, height: 640 });
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await expect(bar).toBeHidden();
  for (const name of ['a.pdf', 'b.pdf', 'c.pdf', 'd.pdf']) await page.getByRole('checkbox', { name }).check();
  await expect(bar).toContainText('4 selected');
  await expect(bar.locator('.recent-icon')).toHaveCount(3);
  await page.waitForTimeout(400);
  const box = await bar.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(320);
  expect(await bar.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

  await page.getByRole('checkbox', { name: 'a.pdf' }).uncheck();
  await bar.getByRole('button', { name: 'Remove' }).click();
  await expect(page.locator('.recent-item')).toHaveText([/a\.pdf/]);
  await expect(bar).toBeHidden();
  await page.locator('#recent-undo').click();
  await expect(page.locator('.recent-item')).toHaveCount(4);

  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await page.getByRole('checkbox', { name: 'a.pdf' }).check();
  await page.keyboard.press('Escape');
  await expect(bar).toBeHidden();
  await expect(page.getByRole('checkbox')).toHaveCount(0);
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await page.getByRole('checkbox', { name: 'a.pdf' }).check();
  await page.locator('#tab-send').click();
  await expect(bar).toBeHidden();
});

test('a wrong sender ID marks the field until it is changed', async ({ newDevice }) => {
  const page = await newDevice(moving);
  await page.goto('/');
  await page.locator('#tab-recv').click();
  const input = page.locator('#recv-id');
  await input.fill('cs-nobody');
  await page.locator('#connect-btn').click();
  await expect(page.locator('#recv-status-text')).toContainText('Sender not found', { timeout: 10000 });
  await expect(input).toHaveAttribute('aria-invalid', 'true');
  await input.press('End');
  await input.pressSequentially('x');
  await expect(input).not.toHaveAttribute('aria-invalid');
});

test('the receive card keeps its size while its ID loads, and goes away when none comes', async ({ newDevice }) => {
  const page = await newDevice(moving);
  await page.goto('/');
  const card = page.locator('#recv-qr-card');
  await page.locator('#tab-recv').click();
  await expect(page.locator('#recv-my-id')).toHaveText(/^cs-/);
  await expect(card).not.toHaveClass(/loading/);
  const height = () => card.evaluate((e) => e.offsetHeight);
  const ready = await height();
  await page.evaluate(() => {
    setReceiveQrState('loading');
    document.getElementById('recv-qr-canvas').textContent = '';
    document.getElementById('recv-push-link').textContent = '';
  });
  expect(Math.abs((await height()) - ready)).toBeLessThanOrEqual(1);

  const offline = await newDevice(moving);
  await offline.context().route('**/peerjs.min.js', (r) => r.abort());
  await offline.goto('/#recent');
  await expect(offline.locator('#recv-qr-card')).toBeHidden();
  await expect(offline.locator('#send-status-text')).toContainText('Could not load');
  await expect(offline.locator('#panel-recent')).toBeVisible();
});

test('a finished transfer turns the bar green with one burst that cleans up', async ({ newDevice }) => {
  const page = await newDevice(moving);
  await page.context().addInitScript(() => {
    // A popup swaps its first empty document for the real one, so wait for the script, not for an event.
    const wait = setInterval(() => {
      if (typeof Motion === 'undefined') return;
      clearInterval(wait);
      const burst = Motion.burst;
      window.dots = [];
      Motion.burst = (el) => { burst(el); window.dots.push(document.querySelectorAll('.particle').length); };
    }, 5);
  });
  await page.goto('/');
  await page.locator('#mode-local').click();
  await page.setInputFiles('#local-file-input', [file('a.txt', 'a'), file('b.txt', 'b')]);
  const [tab] = await Promise.all([page.waitForEvent('popup'), page.locator('#local-step2 button').first().click()]);
  await expect(tab.locator('.recv-item')).toHaveCount(2);
  await expect(tab.locator('#local-recv-tunnel')).toHaveClass(/done/);
  expect(await tab.evaluate(() => window.dots)).toEqual([12]);
  await expect(tab.locator('.particle')).toHaveCount(0);
});
