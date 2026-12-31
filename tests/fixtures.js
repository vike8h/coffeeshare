const base = require('@playwright/test');
const fs = require('fs');

const qrcode = fs.readFileSync(require.resolve('qrcodejs/qrcode.min.js'), 'utf8');
const peerjs = fs.readFileSync(require.resolve('peerjs/dist/peerjs.min.js'), 'utf8');

// Same PeerJS library as the live site, pointed at the local server.
const localPeer = `;(() => {
  const Real = window.Peer;
  window.Peer = function (id, opts) {
    if (typeof id === 'object') { opts = id; id = undefined; }
    const local = { ...opts, host: '127.0.0.1', port: 9090, path: '/', secure: false, config: { iceServers: [] } };
    return id ? new Real(id, local) : new Real(local);
  };
})();`;

async function prepare(context) {
  const js = (body) => (route) => route.fulfill({ contentType: 'text/javascript', body });
  await context.route('**/qrcode.min.js', js(qrcode));
  await context.route('**/peerjs.min.js', js(peerjs + localPeer));
  await context.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.fulfill({ contentType: 'text/css', body: '' }));
}

// newDevice() is a separate browser profile, like a second phone or laptop.
// Every test fails if any page in it throws a script error.
const test = base.test.extend({
  newDevice: async ({ browser, baseURL }, use) => {
    const contexts = [];
    const errors = [];
    await use(async (options = {}) => {
      const context = await browser.newContext({ baseURL, reducedMotion: 'reduce', ...options });
      contexts.push(context);
      context.on('page', (page) => page.on('pageerror', (e) => errors.push(e.message)));
      await prepare(context);
      return context.newPage();
    });
    await Promise.all(contexts.map((c) => c.close()));
    base.expect(errors, 'script errors on the page').toEqual([]);
  },
});

const file = (name, content, mimeType = 'text/plain') => ({ name, mimeType, buffer: Buffer.from(content) });

module.exports = { test, expect: base.expect, file, prepare };
