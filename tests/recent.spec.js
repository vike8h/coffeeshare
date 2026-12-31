const { test, expect, file } = require('./fixtures');

const seed = (page) => page.addInitScript(() => {
  if (localStorage.getItem('coffeeshare-recent')) return;
  const item = (id, dir, name) => ({ id, at: Date.now(), dir, name, kind: 'file', size: 2048, mode: 'inet', ok: true });
  localStorage.setItem('coffeeshare-recent', JSON.stringify([item('a', 'sent', 'one.pdf'), item('b', 'received', 'two.jpg')]));
});

test('filter, remove, clear and undo', async ({ newDevice }) => {
  const page = await newDevice();
  await seed(page);
  await page.goto('/#recent');
  const rows = page.locator('.recent-item');
  await expect(rows).toHaveCount(2);

  await page.getByRole('button', { name: 'Received', exact: true }).click();
  await expect(rows).toHaveText([/two\.jpg/]);
  await page.getByRole('button', { name: 'All', exact: true }).click();

  await page.getByRole('button', { name: 'Remove one.pdf from history' }).click();
  await expect(rows).toHaveCount(1);
  await expect(page.locator('#recent-undo')).toBeFocused();
  await page.locator('#recent-undo').click();
  await expect(rows).toHaveCount(2);

  await page.getByRole('button', { name: 'Clear all' }).click({ delay: 1000 }); // press and hold
  await expect(page.getByText('No transfers yet')).toBeVisible();
  await page.locator('#recent-undo').click();
  await page.reload();
  await expect(rows).toHaveCount(2);
});

// Real file handles from the browser's private storage stand in for the system file window.
const fakePickers = () => {
  const dir = () => navigator.storage.getDirectory();
  window.shown = [];
  window.showSaveFilePicker = async (o) => (await dir()).getFileHandle(o.suggestedName, { create: true });
  window.showOpenFilePicker = async (o) => { window.shown.push(o.startIn.name); throw new DOMException('closed', 'AbortError'); };
};

async function receiveLocally(newDevice, setup) {
  const page = await newDevice();
  await page.context().addInitScript(setup);
  await page.goto('/');
  await page.locator('#mode-local').click();
  await page.setInputFiles('#local-file-input', [file('note.txt', 'hello'), file('page.html', '<script></script>', 'text/html')]);
  const [tab] = await Promise.all([page.waitForEvent('popup'), page.locator('#local-step2 button').first().click()]);
  await expect(tab.locator('.recv-item')).toHaveCount(2);
  return tab;
}

const find = async (page, name) => {
  await page.locator('#tab-recent').click();
  await page.getByRole('button', { name: 'Received', exact: true }).click();
  await page.getByRole('button', { name: 'Find ' + name }).click();
  return page.locator('.recent-find');
};

test('Find opens the folder of a saved file, also after a reload', async ({ newDevice, browser }) => {
  const page = await receiveLocally(newDevice, fakePickers);
  await page.locator('.btn-download').first().click();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('coffeeshare-recent'))).toContain('savedAs');

  const panel = await find(page, 'note.txt');
  await panel.getByRole('button', { name: 'Show folder' }).click();
  expect(await page.evaluate(() => window.shown)).toEqual(['note.txt']);

  await page.goto('/');
  await find(page, 'note.txt');
  if (browser.version().startsWith('153.')) {
    // Chrome 153 crashes when it reads a stored handle, so the app must not store one. See js/recent.js.
    await expect(panel).toContainText('Downloads folder');
    await expect(panel.getByRole('button', { name: 'Show folder' })).toHaveCount(0);
    return;
  }
  await panel.getByRole('button', { name: 'Show folder' }).click();
  expect(await page.evaluate(() => window.shown)).toEqual(['note.txt']);

  await page.evaluate(async () => (await navigator.storage.getDirectory()).removeEntry('note.txt'));
  await panel.getByRole('button', { name: 'Open' }).click();
  await expect(panel).toContainText('File not found');
});

test('Find explains where to look when the browser cannot open folders', async ({ newDevice }) => {
  const page = await receiveLocally(newDevice, () => {
    delete window.showSaveFilePicker;
    delete window.showOpenFilePicker;
  });
  const unsaved = await find(page, 'page.html');
  await expect(unsaved).toContainText('not saved this file yet');
  // HTML could run scripts with this site's rights, so it must not get an Open button.
  await expect(unsaved.getByRole('button', { name: 'Open' })).toHaveCount(0);

  await Promise.all([page.waitForEvent('download'), unsaved.getByRole('button', { name: 'Save file' }).click()]);
  await expect(unsaved).toContainText('Downloads folder');
  await expect(unsaved.getByRole('button', { name: 'Show folder' })).toHaveCount(0);
});
