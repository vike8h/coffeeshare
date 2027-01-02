const fs = require('fs');
const { test, expect, file } = require('./fixtures');

const rows = (page) => page.locator('.recent-item');

// Sender picks files, receiver opens the share link and connects.
async function connect(newDevice, files, prepareSender = () => {}, prepareReceiver = () => {}) {
  const sender = await newDevice();
  const receiver = await newDevice({ acceptDownloads: true });
  // Use normal downloads. The save window of Chrome cannot be driven by a test.
  await receiver.addInitScript(() => { delete window.showSaveFilePicker; });
  await sender.goto('/');
  await sender.evaluate(prepareSender);
  await sender.setInputFiles('#file-input', files);
  await expect(sender.locator('#share-link')).toHaveText(/\?rid=/);
  await receiver.goto(await sender.locator('#share-link').textContent());
  await receiver.evaluate(prepareReceiver);
  await receiver.locator('#connect-btn').click();
  return { sender, receiver };
}

test('internet mode delivers files and links between two devices', async ({ newDevice }) => {
  const { sender, receiver } = await connect(newDevice, [file('hello.txt', 'hello there'), file('<b>.txt', 'x')]);
  await expect(receiver.locator('.recv-item')).toHaveCount(2);

  const [download] = await Promise.all([
    receiver.waitForEvent('download'),
    receiver.locator('.btn-download').first().click(),
  ]);
  expect(fs.readFileSync(await download.path(), 'utf8')).toBe('hello there');

  await sender.locator('#inet-kind-text').click();
  await sender.locator('#inet-text-input').fill('https://example.com/private-link');
  await sender.locator('#inet-send-text-btn').click();
  await expect(receiver.locator('.text-recv-body')).toHaveText('https://example.com/private-link');

  for (const page of [sender, receiver]) {
    await page.locator('#tab-recent').click();
    await expect(rows(page)).toHaveCount(3);
    // The list must never hold message text.
    expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('private-link');
  }
});

test('nothing is sent before the receiver says it is ready', async ({ newDevice }) => {
  // Without this order the first message, and with it the first file, sometimes got lost.
  const record = () => {
    window.order = [];
    const original = whenReady;
    whenReady = (c, start) => {
      const send = c.send.bind(c);
      c.send = (m) => { order.push('send ' + m.type); return send(m); };
      c.on('data', (m) => order.push('got ' + m.type));
      original(c, start);
    };
  };
  const { sender, receiver } = await connect(newDevice, [file('a.txt', 'a')], record);
  await expect(receiver.locator('.recv-item')).toHaveCount(1);
  const order = await sender.evaluate(() => window.order);
  expect(order).toContain('got ready');
  expect(order.indexOf('got ready')).toBeLessThan(order.indexOf('send meta'));
});

test('still works with an older tab that never says ready', async ({ newDevice }) => {
  const oldTab = () => { whenReady = () => {}; };
  const { sender, receiver } = await connect(newDevice, [file('a.txt', 'a')], () => {}, oldTab);
  await expect(receiver.locator('.recv-item')).toHaveCount(1);
  await expect(receiver.locator('#recv-status-text')).toContainText('Done');
  await expect(sender.locator('#send-status-text')).toContainText('File sent'); // it cannot wait for an answer
});

test('scanning the code on the receiving screen pushes files to it', async ({ newDevice }) => {
  const screen = await newDevice();
  const phone = await newDevice();
  await screen.goto('/');
  await screen.locator('#tab-recv').click();
  await expect(screen.locator('#recv-push-link')).toHaveText(/\?sid=/);
  await phone.goto(await screen.locator('#recv-push-link').textContent());
  await expect(phone.locator('#push-banner-text')).toContainText('Connected to screen');
  await phone.setInputFiles('#file-input', [file('a.txt', 'a'), file('b.txt', 'b')]);
  await expect(screen.locator('.recv-item')).toHaveCount(2);
});

test('a transfer that is cut off is logged as stopped on both sides', async ({ newDevice }) => {
  const big = file('big.bin', Buffer.alloc(45e6, 1), 'application/octet-stream');
  // Send slowly and hang up on the first piece, so the result does not depend on computer speed.
  const sendSlowly = () => { yieldTick = () => new Promise((done) => setTimeout(done, 20)); };
  const hangUpEarly = () => {
    const original = setTunnel;
    setTunnel = (...args) => {
      original(...args);
      if (recvSize > 0) conn.close();
    };
  };
  const { sender, receiver } = await connect(newDevice, [big], sendSlowly, hangUpEarly);

  await expect(sender.locator('#send-status-text')).toContainText('disconnected', { timeout: 12_000 });
  await sender.locator('#tab-recent').click();
  await expect(rows(sender)).toContainText('Send stopped');
  await receiver.locator('#tab-recent').click();
  await expect(rows(receiver)).toContainText('Receive stopped');
});

// The receiver gets everything but keeps its answers back until release() runs.
const holdAnswers = () => {
  const original = whenReady;
  const held = [];
  whenReady = (c, start) => {
    const send = c.send.bind(c);
    c.send = (m) => (m.type === 'got' ? held.push(() => send(m)) : send(m));
    original(c, start);
  };
  window.release = () => held.splice(0).forEach((go) => go());
};

test('sent is shown only after the receiver has the file', async ({ newDevice }) => {
  const { sender, receiver } = await connect(newDevice, [file('a.txt', 'a'), file('b.txt', 'b')], () => {}, holdAnswers);
  const status = sender.locator('#send-status-text');
  await expect(receiver.locator('.recv-item')).toHaveCount(2);
  await expect(status).toContainText('Almost done');
  await expect(rows(sender)).toHaveCount(0);
  await expect(sender.locator('#send-tunnel')).not.toHaveClass(/done/);
  await receiver.evaluate(() => release());
  await expect(status).toContainText('All 2 files sent');
  await expect(sender.locator('#send-tunnel')).toHaveClass(/done/);
  await expect(rows(sender)).toHaveCount(2);

  await sender.locator('#inet-kind-text').click();
  await sender.locator('#inet-text-input').fill('a note');
  await sender.locator('#inet-send-text-btn').click();
  await expect(receiver.locator('.text-recv-body')).toHaveText('a note');
  await expect(status).toContainText('Sending text');
  await receiver.evaluate(() => conn.close());
  await expect(status).toContainText('before the text arrived');
  await sender.locator('#tab-recent').click();
  await expect(rows(sender).first()).toContainText('Send stopped');
});

test('a receiver that leaves at the very end is not counted as sent', async ({ newDevice }) => {
  const { sender, receiver } = await connect(newDevice, [file('a.txt', 'a')], () => {}, holdAnswers);
  await expect(sender.locator('#send-status-text')).toContainText('Almost done');
  await receiver.evaluate(() => conn.close());
  await expect(sender.locator('#send-status-text')).toContainText('disconnected');
  await sender.locator('#tab-recent').click();
  await expect(rows(sender)).toHaveText([/Send stopped/]);
});

test('closing the local receive tab early is not counted as sent', async ({ newDevice }) => {
  const page = await newDevice();
  await page.goto('/');
  await page.evaluate(() => { yieldTick = () => new Promise((done) => setTimeout(done, 200)); });
  await page.locator('#mode-local').click();
  await page.setInputFiles('#local-file-input', file('big.bin', Buffer.alloc(8e6, 1)));
  const open = () => Promise.all([page.waitForEvent('popup'), page.locator('#local-step2 button').first().click()]);
  const [tab] = await open();
  await expect(tab.locator('#local-recv-status-text')).toContainText('Receiving');
  await tab.close({ runBeforeUnload: true });
  await expect(page.locator('#local-send-status-text')).toContainText('was closed');
  await expect(rows(page)).toHaveCount(1);

  // A new receive tab gets the whole file.
  await page.evaluate(() => { yieldTick = () => new Promise((done) => setTimeout(done)); });
  const [again] = await open();
  await expect(again.locator('.recv-item')).toHaveCount(1);
  await expect(page.locator('#local-send-status-text')).toContainText('Sent.');
  await page.locator('#tab-recent').click();
  await page.locator('[data-recent-filter=sent]').click(); // both tabs share one list
  await expect(rows(page)).toHaveText([/Sent/, /Send stopped/]);
});

test('local mode delivers text and files to another tab', async ({ newDevice }) => {
  const page = await newDevice();
  await page.goto('/');
  await page.locator('#mode-local').click();
  await page.locator('#local-kind-text').click();
  await page.locator('#local-text-input').fill('a note');
  await page.locator('#local-send-text-btn').click();
  await page.locator('#local-kind-files').click();
  await page.setInputFiles('#local-file-input', file('a.txt', 'local'));

  const [tab] = await Promise.all([page.waitForEvent('popup'), page.locator('#local-step2 button').first().click()]);
  await expect(tab.locator('.recv-item')).toHaveCount(1);
  await expect(tab.locator('.text-recv-body')).toHaveText('a note'); // once, not twice
});
