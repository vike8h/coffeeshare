'use strict';

// ============================================================
// STATE
// ============================================================
let peer, conn;
let myPeerId = null;
let targetReceiverId = null;
let selectedFiles = [];
let localSelectedFiles = [];
let pendingTexts = [];
let localPendingTexts = [];
let receivedFilesInet = [];
let receivedFilesLocal = [];
let customIdVal = '';
let useCustomId = false;
let useSecure   = false;
let currentMode = 'inet'; // 'inet' | 'local'
let currentDir  = 'send'; // 'send' | 'recv' | 'recent'
let sendKind    = { inet: 'files', local: 'files' };

let recvChunks = [], recvMeta = null, recvSize = 0;
let recvTransferActive = false;
let sendTransferActive = false;
let inetSendRunId = 0;
let localSendRunId = 0;
let activeObjectUrls = [];
const fileHandles = new WeakMap(); // File -> handle, so Recent can find sent files later
let autoIdRetries = 0;

let localBC = null;
let localChannelId = null;
let localRecvBC = null;
let localRecvTimer = null;
let localReceiverSeen = false; // a receive tab has asked for this channel's items

const CHUNK = 64 * 1024;
const MAX_BUFFERED = 4 * 1024 * 1024;
const LOW_BUFFERED = 1 * 1024 * 1024;

const ICE_SERVERS = [
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' }
];

function generateShortId() {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  let out = 'cs-';
  for (let i = 0; i < 6; i++) {
    out += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return out;
}

// ============================================================
// MODE + DIRECTION + KIND SWITCHING
// ============================================================
function switchMode(mode) {
  currentMode = mode;
  const isInet = mode === 'inet';

  document.getElementById('mode-inet').className  = 'mode-btn ' + (isInet  ? 'active-inet'  : '');
  document.getElementById('mode-local').className = 'mode-btn ' + (!isInet ? 'active-local' : '');
  document.getElementById('mode-inet').setAttribute('aria-checked', isInet ? 'true' : 'false');
  document.getElementById('mode-local').setAttribute('aria-checked', !isInet ? 'true' : 'false');

  updateSubPanels();
  syncRovingFocus();
}

function switchDir(dir) {
  currentDir = dir;

  ['send', 'recv', 'recent'].forEach(d => {
    const on = d === dir;
    const tab = document.getElementById('tab-' + d);
    tab.classList.toggle('active', on);
    tab.setAttribute('aria-selected', String(on));
    setShow('panel-' + d, on);
  });

  // The connection type has no meaning for the history list.
  document.getElementById('mode-picker').hidden = dir === 'recent';
  if (dir === 'recent') Recent.open();
  else Recent.close();
  const headerLink = document.getElementById('header-recent');
  if (dir === 'recent') headerLink.setAttribute('aria-current', 'page');
  else headerLink.removeAttribute('aria-current');

  // Keep #recent in the URL so the screen survives a reload and can be bookmarked.
  const hash = dir === 'recent' ? '#recent' : '';
  if (location.hash !== hash) {
    history.replaceState(history.state, '', location.pathname + location.search + hash);
  }

  updateSubPanels();
  syncRovingFocus();
}

// Tab groups are one Tab stop. Arrow keys move inside the group.
const ROVING = '[role="tablist"], [role="radiogroup"]';

function syncRovingFocus() {
  document.querySelectorAll(ROVING).forEach(group => {
    group.querySelectorAll('[role="tab"], [role="radio"]').forEach(item => {
      const on = (item.getAttribute('aria-selected') || item.getAttribute('aria-checked')) === 'true';
      item.tabIndex = on ? 0 : -1;
    });
  });
}

function bindRovingFocus() {
  document.querySelectorAll(ROVING).forEach(group => {
    group.addEventListener('keydown', e => {
      const items = Array.from(group.querySelectorAll('[role="tab"], [role="radio"]'));
      const at = items.indexOf(document.activeElement);
      if (at < 0) return;
      let next;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (at + 1) % items.length;
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (at - 1 + items.length) % items.length;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = items.length - 1;
      else return;
      e.preventDefault();
      items[next].click();
      items[next].focus();
    });
  });
  syncRovingFocus();
}

function switchSendKind(mode, kind) {
  sendKind[mode] = kind;
  const isFiles = kind === 'files';
  const filesTab = document.getElementById(mode + '-kind-files');
  const textTab  = document.getElementById(mode + '-kind-text');
  const filesWrap = document.getElementById(mode + '-files-wrap');
  const textWrap  = document.getElementById(mode + '-text-wrap');

  if (filesTab) {
    filesTab.classList.toggle('active', isFiles);
    filesTab.setAttribute('aria-selected', isFiles ? 'true' : 'false');
  }
  if (textTab) {
    textTab.classList.toggle('active', !isFiles);
    textTab.setAttribute('aria-selected', !isFiles ? 'true' : 'false');
  }
  if (filesWrap) filesWrap.style.display = isFiles ? 'flex' : 'none';
  if (textWrap)  textWrap.classList.toggle('show', !isFiles);
  syncRovingFocus();
}

function updateSubPanels() {
  const isInet = currentMode === 'inet';
  setShow('sub-inet-send',  isInet);
  setShow('sub-local-send', !isInet);
  setShow('sub-inet-recv',  isInet);
  setShow('sub-local-recv', !isInet);
}

function setShow(id, show) {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.toggle('show', show);
}

// ============================================================
// CUSTOM ID
// ============================================================
function sanitiseId(input) {
  const typed = input.value.toLowerCase();
  input.value = typed.replace(/[^a-z0-9\-]/g, '');
  setInvalid(input.id, false);
  if (input.value !== typed) Motion.nudge(input);
}

// Marks a text field as wrong until the visitor types again.
function setInvalid(id, wrong) {
  const input = document.getElementById(id);
  if (wrong) {
    input.setAttribute('aria-invalid', 'true');
    Motion.nudge(input);
  } else {
    input.removeAttribute('aria-invalid');
  }
}

function onToggleCustomId() {
  useCustomId = document.getElementById('custom-id-toggle').checked;
  setShow('custom-id-row', useCustomId);
  if (!useCustomId) { customIdVal = ''; restartPeer(); }
}

function onToggleSecure() {
  useSecure = document.getElementById('secure-toggle').checked;
  document.getElementById('secure-pill').classList.toggle('show', useSecure);
  if (peer) restartPeer();
}

function applyCustomId() {
  const v = document.getElementById('custom-id-input').value.trim();
  if (!v) {
    showStatus('send-status', 'err', 'Type an ID first, then tap Save.');
    setInvalid('custom-id-input', true);
    return;
  }
  customIdVal = v;
  restartPeer();
}

function buildPeerId() {
  if (!useCustomId || !customIdVal) return generateShortId();
  if (useSecure) return customIdVal + '-' + Math.random().toString(36).slice(2, 7);
  return customIdVal;
}

function restartPeer() {
  inetSendRunId++;
  sendTransferActive = false;
  autoIdRetries = 0;
  if (conn) { try { conn.close(); } catch(e) {} conn = null; }
  if (peer) { try { peer.destroy(); } catch(e) {} peer = null; }
  myPeerId = null;
  setShow('share-block', false);
  setReceiveQrState('loading');
  hideTunnel('send');
  showStatus('send-status', 'waiting', 'Getting a new sender ID…');
  initPeer();
}

// ============================================================
// PEER (INTERNET)
// ============================================================
function handlePeerError(e) {
  const isRecv = currentDir === 'recv' && currentMode === 'inet';
  const statusId = isRecv ? 'recv-status' : 'send-status';
  const type = e && e.type;

  if (type === 'unavailable-id') {
    if ((!useCustomId || !customIdVal) && autoIdRetries < 3) {
      autoIdRetries++;
      if (peer) { try { peer.destroy(); } catch(err) {} peer = null; }
      initPeer();
      return;
    }
    showStatus('send-status', 'err', 'That ID is already taken. Change the custom ID and try again.');
    setInvalid('custom-id-input', true);
  } else if (type === 'peer-unavailable') {
    const msg = targetReceiverId
      ? 'Receiving screen not found. Make sure it is still open and try again.'
      : 'Sender not found. Check the ID and make sure the sender tab is open.';
    showStatus(targetReceiverId ? 'send-status' : 'recv-status', 'err', msg);
    if (!targetReceiverId) setInvalid('recv-id', true);
    recvTransferActive = false;
  } else if (type === 'network' || type === 'server-error' || type === 'socket-error' || type === 'socket-closed') {
    showStatus(statusId, 'err', 'Lost connection to the relay. Check your internet and reload.');
  } else {
    showStatus(statusId, 'err', 'Could not connect to the relay. Check your internet and reload.');
  }
  if (!myPeerId) setReceiveQrState('hidden'); // no ID is coming, so stop showing a loading card
}

function createPeerInstance(id) {
  const opts = {
    debug: 0,
    config: {
      iceServers: ICE_SERVERS,
      iceCandidatePoolSize: 4
    }
  };
  return id ? new Peer(id, opts) : new Peer(opts);
}

function initPeer() {
  if (typeof Peer === 'undefined') { // its script was blocked or did not load
    setReceiveQrState('hidden');
    showStatus('send-status', 'err', 'Could not load the connection library. Check your internet and reload.');
    return;
  }
  const id = buildPeerId();
  peer = createPeerInstance(id);

  peer.on('open', pid => {
    myPeerId = pid;
    autoIdRetries = 0;
    renderReceiveQr(pid);
    if (!targetReceiverId) {
      showStatus('send-status', 'ok', 'Your ID is ready. Pick files or type text to share.');
      if (selectedFiles.length || pendingTexts.length) revealShareBlock(pid);
    }
  });

  peer.on('connection', c => {
    if (conn && conn !== c) {
      try { conn.close(); } catch(e) {}
    }
    conn = c;
    inetSendRunId++;
    sendTransferActive = false;

    const hasOutbound = selectedFiles.length > 0 || pendingTexts.length > 0;
    if (hasOutbound) {
      showStatus('send-status', 'live', 'Receiver connected. Preparing…');
    } else {
      showStatus('recv-status', 'live', 'Sender connected. Waiting for files or text…');
    }

    attachIncomingListeners(c, () => {
      if (sendTransferActive) {
        inetSendRunId++;
        sendTransferActive = false;
        showStatus('send-status', 'err', 'Receiver disconnected before the transfer finished.');
      }
    });

    whenReady(c, () => {
      if (pendingTexts.length) flushPendingTexts(c);
      if (selectedFiles.length) sendFiles();
      else if (pendingTexts.length === 0 && currentDir === 'send') {
        showStatus('send-status', 'ok', 'Receiver connected. Choose files or send text.');
      }
    });
  });

  peer.on('disconnected', () => {
    if (!sendTransferActive && !recvTransferActive) {
      showStatus(currentDir === 'recv' ? 'recv-status' : 'send-status', 'waiting', 'Relay connection paused. Reconnecting…');
    }
  });

  peer.on('error', handlePeerError);
}

// Sending only puts data on its way. Each file and text carries an id, and the other side
// answers { type: 'got', id } once it really has it. Only then is it shown and logged as sent.
let lastSendId = 0;
const nextSendId = () => 's' + (++lastSendId);

function makeDeliveries() {
  const waiting = new Map(); // id -> function called with true (arrived) or false (lost)
  const settle = (id, ok) => {
    const done = waiting.get(id);
    waiting.delete(id);
    if (done) done(ok);
  };
  return {
    answers: false, // older open tabs never answer, so for them "on its way" has to do
    expect(id, log) {
      if (!this.answers) { log(true); return Promise.resolve(true); }
      return new Promise(resolve => waiting.set(id, ok => { log(ok); resolve(ok); }));
    },
    got: id => settle(id, true),
    lost: () => [...waiting.keys()].forEach(id => settle(id, false))
  };
}

// The first message sent right after a connection opens can get lost, because the other
// browser may not be listening yet. So each side says "ready" when it opens, and nothing
// else is sent until the other side has said it. READY_WAIT covers older open tabs that never do.
const READY_WAIT = 1500;

function whenReady(c, start) {
  let heard = false;
  c.deliveries = makeDeliveries();
  c.on('close', c.deliveries.lost);
  const go = () => {
    if (c.isReady || !c.open || conn !== c) return;
    c.isReady = true;
    start();
  };
  c.on('data', d => {
    if (d && d.type === 'got') c.deliveries.got(d.id);
    if (!d || d.type !== 'ready') return;
    heard = true;
    c.deliveries.answers = !!d.answers;
    go();
  });
  c.on('open', () => {
    c.send({ type: 'ready', answers: true });
    if (heard) go();
    else setTimeout(go, READY_WAIT);
  });
}

function attachIncomingListeners(activeConn, onCloseExtra) {
  let recvStartedAt = 0;
  let lastUiUpdate = 0;

  activeConn.on('data', d => {
    if (conn !== activeConn || !d) return;

    if (d.type === 'text') {
      if (currentDir !== 'recv') switchDir('recv');
      if (currentMode !== 'inet') switchMode('inet');
      buildTextCard('recv-list', String(d.text || ''), false);
      if (d.id) activeConn.send({ type: 'got', id: d.id });
      logText('received', 'inet', String(d.text || ''));
      showStatus('recv-status', 'ok', 'Text received below.');
      return;
    }

    if (d.type === 'meta') {
      if (currentDir !== 'recv') switchDir('recv');
      if (currentMode !== 'inet') switchMode('inet');
      recvMeta = d;
      recvChunks = [];
      recvSize = 0;
      recvTransferActive = true;
      recvStartedAt = performance.now();
      lastUiUpdate = 0;
      const tag = (typeof d.count === 'number' && d.count > 1) ? '(' + (d.index + 1) + '/' + d.count + ') ' : '';
      showStatus('recv-status', 'live', 'Receiving ' + tag + d.name + '…');
      showTunnel('recv', tag + d.name);
      setTunnel('recv', d.size === 0 ? 100 : 0, '');
    } else if (d.type === 'chunk') {
      if (!recvMeta) return;
      recvChunks.push(d.data);
      recvSize += chunkByteLength(d.data);
      const now = performance.now();
      if (now - lastUiUpdate > 80 || recvSize >= recvMeta.size) {
        const elapsedSec = Math.max((now - recvStartedAt) / 1000, 0.001);
        setTunnel('recv', calcPct(recvSize, recvMeta.size), fmtSpeed(recvSize / elapsedSec));
        lastUiUpdate = now;
      }
    } else if (d.type === 'done') {
      if (!recvMeta) return;
      const isLast = !(typeof recvMeta.count === 'number') || recvMeta.index >= recvMeta.count - 1;
      if (isLast) recvTransferActive = false;
      showStatus('recv-status', 'ok', isLast ? 'Done. All files saved below.' : recvMeta.name + ' saved. Receiving the next file…');
      buildDownload('recv-list', recvChunks, recvMeta, false);
      if (recvMeta.id) activeConn.send({ type: 'got', id: recvMeta.id });
      recvChunks = [];
      recvMeta = null;
      recvSize = 0;
      setTunnel('recv', 100, '');
      if (isLast) finishTunnel('recv');
    }
  });

  activeConn.on('close', () => {
    if (conn !== activeConn) return;
    if (recvTransferActive) {
      if (recvMeta) logFile('received', 'inet', recvMeta, false);
      recvTransferActive = false;
      recvChunks = [];
      recvMeta = null;
      recvSize = 0;
      showStatus('recv-status', 'err', 'Connection closed before the transfer finished. Ask the sender to keep their tab open and retry.');
    }
    if (onCloseExtra) onCloseExtra();
  });

  activeConn.on('error', () => {
    if (conn !== activeConn) return;
    if (recvTransferActive && recvMeta) logFile('received', 'inet', recvMeta, false);
    recvMeta = null;
    recvTransferActive = false;
    showStatus(targetReceiverId ? 'send-status' : 'recv-status', 'err', 'Connection error. Check the ID and try again.');
  });
}

// ============================================================
// RECEIVE-FIRST QR (PUSH TO RECEIVING SCREEN)
// ============================================================
// 'loading' shows a grey outline of the card while the ID is on its way.
function setReceiveQrState(state) {
  const card = document.getElementById('recv-qr-card');
  card.classList.toggle('show', state !== 'hidden');
  card.classList.toggle('loading', state === 'loading');
  card.setAttribute('aria-busy', String(state === 'loading'));
}

function renderReceiveQr(pid) {
  const card = document.getElementById('recv-qr-card');
  const idEl = document.getElementById('recv-my-id');
  const linkEl = document.getElementById('recv-push-link');
  const qrCanvas = document.getElementById('recv-qr-canvas');
  if (!card || !idEl || !linkEl || !qrCanvas) return;

  const link = location.href.split(/[?#]/)[0] + '?sid=' + encodeURIComponent(pid);
  idEl.textContent = pid;
  linkEl.textContent = link;
  qrCanvas.innerHTML = '';
  new QRCode(qrCanvas, {
    text: link, width: 156, height: 156,
    colorDark: '#111927', colorLight: '#ffffff',
    correctLevel: QRCode.CorrectLevel.H
  });
  const qrImg = qrCanvas.querySelector('img');
  if (qrImg) qrImg.alt = 'QR code to push files or text directly to this screen';
  setReceiveQrState('ready');
}

async function connectToPushTarget(sid) {
  targetReceiverId = sid;
  switchDir('send');
  switchMode('inet');

  const idConfig = document.getElementById('inet-id-config');
  if (idConfig) idConfig.style.display = 'none';
  setShow('share-block', false);

  const banner = document.getElementById('push-banner');
  const bannerText = document.getElementById('push-banner-text');
  if (banner) banner.classList.add('show');
  if (bannerText) bannerText.textContent = 'Connecting to screen ' + sid + '…';
  showStatus('send-status', 'live', 'Connecting to receiving screen…');

  if (!peer) initPeer();
  try {
    await waitForPeerOpen(peer);
  } catch (err) {
    handlePeerError(err);
    return;
  }

  if (conn) { try { conn.close(); } catch(e) {} conn = null; }
  const activeConn = peer.connect(sid, { reliable: true });
  conn = activeConn;

  whenReady(activeConn, () => {
    if (bannerText) bannerText.textContent = 'Connected to screen ' + sid;
    showStatus('send-status', 'ok', 'Connected to screen. Pick files or send text to push.');
    if (pendingTexts.length) flushPendingTexts(activeConn);
    if (selectedFiles.length) sendFiles();
  });

  activeConn.on('close', () => {
    if (conn !== activeConn) return;
    if (sendTransferActive) {
      inetSendRunId++;
      sendTransferActive = false;
    }
    showStatus('send-status', 'err', 'Receiving screen disconnected.');
  });

  activeConn.on('error', () => {
    if (conn !== activeConn) return;
    showStatus('send-status', 'err', 'Could not reach receiving screen.');
  });
}

function clearPushTarget() {
  targetReceiverId = null;
  if (conn) { try { conn.close(); } catch(e) {} conn = null; }
  setShow('push-banner', false);
  const idConfig = document.getElementById('inet-id-config');
  if (idConfig) idConfig.style.display = '';
  if (history && history.replaceState) {
    history.replaceState({}, '', location.pathname);
  }
  if (myPeerId) {
    showStatus('send-status', 'ok', 'Your ID is ready. Pick files or type text to share.');
    if (selectedFiles.length || pendingTexts.length) revealShareBlock(myPeerId);
  }
}

// ============================================================
// TEXT / LINK SHARING
// ============================================================
function onTextInput(mode) {
  const input = document.getElementById(mode + '-text-input');
  const count = document.getElementById(mode + '-text-count');
  const btn   = document.getElementById(mode + '-send-text-btn');
  if (!input) return;
  const val = input.value;
  if (count) count.textContent = val.length + (val.length === 1 ? ' char' : ' chars');
  if (btn) btn.disabled = !val.trim();
}

function sendTextItem(mode) {
  const input = document.getElementById(mode + '-text-input');
  if (!input) return;
  const text = input.value.trim();
  if (!text) return;

  if (mode === 'inet') {
    if (conn && conn.open && conn.isReady) {
      pendingTexts.push(text);
      flushPendingTexts(conn);
      input.value = '';
      onTextInput('inet');
    } else {
      pendingTexts.push(text);
      input.value = '';
      onTextInput('inet');
      if (myPeerId && !targetReceiverId) revealShareBlock(myPeerId);
      showStatus('send-status', 'ok', 'Text queued (' + pendingTexts.length + '). Share the link or QR to deliver.');
    }
  } else {
    input.value = '';
    onTextInput('local');
    if (localBC && localReceiverSeen) {
      sendLocalTexts(localBC, [text]);
    } else {
      localPendingTexts.push(text);
      if (!localBC) startLocalServer(localSelectedFiles);
      showStatus('local-send-status', 'local-ok', 'Text ready. Open the receive tab to deliver.');
    }
  }
}

function flushPendingTexts(activeConn) {
  if (!activeConn || !activeConn.open || !pendingTexts.length) return;
  while (pendingTexts.length) {
    const t = pendingTexts.shift();
    const id = nextSendId();
    showStatus('send-status', 'live', 'Sending text…');
    activeConn.send({ type: 'text', id, text: t, ts: Date.now() });
    activeConn.deliveries.expect(id, ok => logText('sent', 'inet', t, ok)).then(ok => {
      if (sendTransferActive || conn !== activeConn) return; // the status row is about something newer
      if (ok) showStatus('send-status', 'ok', 'Text delivered to receiver.');
      else showStatus('send-status', 'err', 'Receiver disconnected before the text arrived.');
    });
  }
}

// ============================================================
// RECENT TRANSFERS LOG
// ============================================================
function logFile(dir, mode, file, ok, blob) {
  // Received files pass their blob, sent files are the blob.
  const data = blob || (file instanceof File ? file : null);
  return Recent.add({ dir, mode, ok, kind: 'file', name: file.name, size: file.size }, data, fileHandles.get(file));
}

// Only the length of a message is saved, never the message.
function logText(dir, mode, text, ok = true) {
  Recent.add({ dir, mode, ok, kind: extractSafeHttpUrl(text) ? 'link' : 'text', size: text.length });
}

function extractSafeHttpUrl(text) {
  const trimmed = text.trim();
  if (!/^https?:\/\/\S+$/i.test(trimmed)) return null;
  try {
    const u = new URL(trimmed);
    return (u.protocol === 'http:' || u.protocol === 'https:') ? u.href : null;
  } catch (e) {
    return null;
  }
}

function buildTextCard(listId, text, isLocal) {
  const list = document.getElementById(listId);
  if (!list) return;
  const safeUrl = extractSafeHttpUrl(text);
  const item = document.createElement('div');
  item.className = 'text-recv-item';

  const body = document.createElement('div');
  body.className = 'text-recv-body' + (safeUrl ? ' is-url' : '');
  body.textContent = text;

  const foot = document.createElement('div');
  foot.className = 'text-recv-foot';

  const meta = document.createElement('span');
  meta.className = 'text-recv-meta';
  meta.textContent = safeUrl ? 'Link' : text.length + ' chars';

  const actions = document.createElement('div');
  actions.className = 'text-recv-actions';

  if (safeUrl) {
    const openLink = document.createElement('a');
    openLink.className = 'btn-download';
    openLink.href = safeUrl;
    openLink.target = '_blank';
    openLink.rel = 'noopener noreferrer';
    openLink.textContent = 'Open';
    actions.appendChild(openLink);
  }

  const copyBtn = document.createElement('button');
  copyBtn.className = 'btn-copy';
  copyBtn.type = 'button';
  copyBtn.textContent = 'Copy';
  copyBtn.onclick = () => {
    const flash = () => {
      copyBtn.textContent = 'Copied';
      setTimeout(() => { copyBtn.textContent = 'Copy'; }, 1600);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(flash).catch(() => fallbackCopy(text, flash));
    } else {
      fallbackCopy(text, flash);
    }
  };
  actions.appendChild(copyBtn);

  foot.appendChild(meta);
  foot.appendChild(actions);
  item.appendChild(body);
  item.appendChild(foot);
  list.appendChild(item);
}

// ============================================================
// DRAG AND DROP
// ============================================================
function onDrag(e, zoneId, over) {
  e.preventDefault();
  document.getElementById(zoneId).classList.toggle('drag', over);
}

function onDrop(e, mode) {
  e.preventDefault();
  const zoneId = mode === 'inet' ? 'dropzone' : 'local-dropzone';
  document.getElementById(zoneId).classList.remove('drag');
  // Handles must be asked for during the drop event. Items and files are in the same order.
  const files = Array.from(e.dataTransfer.files || []);
  Array.from(e.dataTransfer.items || []).filter(i => i.kind === 'file').forEach((item, i) => {
    if (!item.getAsFileSystemHandle || !files[i]) return;
    item.getAsFileSystemHandle().then(h => {
      if (h && h.kind === 'file') fileHandles.set(files[i], h);
    }).catch(() => {});
  });
  if (files.length) onFileSelect(e.dataTransfer.files, mode);
}

// Chrome and Edge: use the picker that also returns a handle. Others keep the normal file input.
function bindFilePickers() {
  if (!window.showOpenFilePicker) return;
  [['file-input', 'inet'], ['file-input-more', 'inet'], ['local-file-input', 'local'], ['local-file-input-more', 'local']].forEach(([id, mode]) => {
    document.getElementById(id).addEventListener('click', async e => {
      e.preventDefault();
      let files;
      try {
        const picked = await window.showOpenFilePicker({ multiple: true });
        files = await Promise.all(picked.map(async h => {
          const file = await h.getFile();
          fileHandles.set(file, h);
          return file;
        }));
      } catch (err) {
        if (err.name !== 'AbortError') {
          showStatus(mode === 'inet' ? 'send-status' : 'local-send-status', 'err', 'Could not read that file. Try again or drag it here.');
        }
        return;
      }
      onFileSelect(files, mode);
    });
  });
}

function onFileSelect(fileList, mode) {
  if (!fileList || !fileList.length) return;
  const incoming = Array.from(fileList);

  if (mode === 'inet') {
    selectedFiles = selectedFiles.concat(incoming);
    document.getElementById('dropzone').style.display = 'none';
    renderFileList('file-pill-list', selectedFiles, 'inet');
    setShow('add-more-row', true);
    if (myPeerId && !targetReceiverId) revealShareBlock(myPeerId);
    document.getElementById('file-input').value = '';
    const more = document.getElementById('file-input-more');
    if (more) more.value = '';
    if (conn && conn.open && conn.isReady && !sendTransferActive) sendFiles();
  } else {
    localSelectedFiles = localSelectedFiles.concat(incoming);
    document.getElementById('local-dropzone').style.display = 'none';
    renderFileList('local-file-pill-list', localSelectedFiles, 'local');
    setShow('local-add-more-row', true);
    document.getElementById('local-file-input').value = '';
    const localMore = document.getElementById('local-file-input-more');
    if (localMore) localMore.value = '';
    startLocalServer(localSelectedFiles);
  }
}

function renderFileList(listId, files, mode) {
  const list = document.getElementById(listId);
  list.innerHTML = '';
  files.forEach((file, idx) => {
    const item = document.createElement('div');
    item.className = 'file-pill';
    item.innerHTML =
      '<span class="file-pill-icon">' + fileTypeIcon(file.name) + '</span>' +
      '<div class="file-pill-info">' +
        '<div class="file-pill-name">' + escHtml(file.name) + '</div>' +
        '<div class="file-pill-size">' + fmtSize(file.size) + '</div>' +
      '</div>' +
      '<button class="file-remove" onclick="removeFile(\'' + mode + '\', ' + idx + ')" aria-label="Remove ' + escHtml(file.name) + '">' + ICON_X + '</button>';
    list.appendChild(item);
  });
}

function removeFile(mode, idx) {
  if (mode === 'inet') {
    inetSendRunId++;
    sendTransferActive = false;
    selectedFiles.splice(idx, 1);
    if (selectedFiles.length) {
      renderFileList('file-pill-list', selectedFiles, 'inet');
    } else {
      document.getElementById('file-pill-list').innerHTML = '';
      if (!pendingTexts.length) document.getElementById('share-block').classList.remove('show');
      document.getElementById('dropzone').style.display = '';
      document.getElementById('file-input').value = '';
      setShow('add-more-row', false);
      hideTunnel('send');
      if (myPeerId && !targetReceiverId) showStatus('send-status', 'ok', 'Your ID is ready. Pick files or type text to share.');
    }
  } else {
    localSendRunId++;
    localSelectedFiles.splice(idx, 1);
    if (localSelectedFiles.length) {
      renderFileList('local-file-pill-list', localSelectedFiles, 'local');
      startLocalServer(localSelectedFiles);
    } else {
      document.getElementById('local-file-pill-list').innerHTML = '';
      document.getElementById('local-dropzone').style.display = '';
      document.getElementById('local-file-input').value = '';
      setShow('local-add-more-row', false);
      if (!localPendingTexts.length) stopLocalServer();
      showStatus('local-send-status', 'idle', localPendingTexts.length ? 'Text ready. Open the receive tab to deliver.' : 'Choose files to create a local link.');
      hideTunnel('local-send');
    }
  }
}

// ============================================================
// SHARE BLOCK (INTERNET)
// ============================================================
function revealShareBlock(id) {
  document.getElementById('share-block').classList.add('show');
  const link = location.href.split(/[?#]/)[0] + '?rid=' + encodeURIComponent(id);
  document.getElementById('share-link').textContent = link;
  const qrCanvas = document.getElementById('qr-canvas');
  qrCanvas.innerHTML = '';
  new QRCode(qrCanvas, {
    text: link, width: 172, height: 172,
    colorDark: '#111927', colorLight: '#ffffff',
    correctLevel: QRCode.CorrectLevel.H
  });
  const qrImg = qrCanvas.querySelector('img');
  if (qrImg) qrImg.alt = 'QR code linking to this file — scan to receive it';
}

function copyText(textElId, btnId) {
  const text = document.getElementById(textElId).textContent;
  const btn = document.getElementById(btnId);
  const flash = () => {
    if (!btn) return;
    const orig = btn.textContent;
    btn.textContent = 'Copied';
    setTimeout(() => { btn.textContent = orig; }, 1800);
  };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(flash).catch(() => fallbackCopy(text, flash));
  } else {
    fallbackCopy(text, flash);
  }
}

function fallbackCopy(text, onDone) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand('copy'); } catch(e) {}
  document.body.removeChild(ta);
  if (onDone) onDone();
}

// ============================================================
// STREAMING + BACKPRESSURE HELPERS
// ============================================================
function calcPct(done, total) {
  if (!total || total <= 0) return 100;
  return Math.max(0, Math.min(100, Math.round((done / total) * 100)));
}

function chunkByteLength(data) {
  if (!data) return 0;
  if (typeof data.byteLength === 'number') return data.byteLength;
  if (typeof data.size === 'number') return data.size;
  return 0;
}

function fmtSpeed(bytesPerSec) {
  if (!isFinite(bytesPerSec) || bytesPerSec <= 0) return '';
  if (bytesPerSec < 1048576) return (bytesPerSec / 1024).toFixed(0) + ' KB/s';
  return (bytesPerSec / 1048576).toFixed(1) + ' MB/s';
}

function waitForBackpressure(dc, isCancelled) {
  if (!dc || typeof dc.bufferedAmount !== 'number' || dc.bufferedAmount <= MAX_BUFFERED) {
    return Promise.resolve();
  }
  return new Promise(resolve => {
    let settled = false;
    let timer = null;
    const finish = () => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (dc.removeEventListener) dc.removeEventListener('bufferedamountlow', onLow);
      resolve();
    };
    const onLow = () => finish();
    try { dc.bufferedAmountLowThreshold = LOW_BUFFERED; } catch(e) {}
    if (dc.addEventListener) dc.addEventListener('bufferedamountlow', onLow);
    const poll = () => {
      if (settled) return;
      if (isCancelled() || dc.readyState !== 'open' || dc.bufferedAmount <= LOW_BUFFERED) {
        finish();
        return;
      }
      timer = setTimeout(poll, 50);
    };
    timer = setTimeout(poll, 50);
  });
}

function yieldTick() {
  return new Promise(resolve => setTimeout(resolve, 0));
}

function waitForPeerOpen(p) {
  if (p && p.open) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (!p) { reject(new Error('No peer')); return; }
    const onOpen = () => { cleanup(); resolve(); };
    const onErr = err => { cleanup(); reject(err); };
    const cleanup = () => {
      p.off('open', onOpen);
      p.off('error', onErr);
    };
    p.on('open', onOpen);
    p.on('error', onErr);
  });
}

// ============================================================
// SEND FILE (INTERNET — STREAMING WITH BACKPRESSURE)
// ============================================================
function sendFiles() {
  if (!conn || !conn.open || !selectedFiles.length) return;
  const runId = ++inetSendRunId;
  const files = selectedFiles.slice();
  sendTransferActive = true;
  sendFilesLoop(files, conn, runId);
}

async function sendFilesLoop(files, activeConn, runId) {
  const isCancelled = () => runId !== inetSendRunId || !activeConn || !activeConn.open;
  let inFlight = null; // file being sent right now, so a stop can be logged
  const arrivals = [];
  try {
    for (let idx = 0; idx < files.length; idx++) {
      if (isCancelled()) return;

      const file = files[idx];
      const total = file.size;
      const label = files.length > 1 ? '(' + (idx + 1) + '/' + files.length + ') ' + file.name : file.name;

      inFlight = file;
      const id = nextSendId();
      activeConn.send({
        type: 'meta',
        id,
        name: file.name,
        size: total,
        mime: file.type || '',
        index: idx,
        count: files.length
      });

      showTunnel('send', label);
      setTunnel('send', total === 0 ? 100 : 0, '');
      showStatus('send-status', 'live', 'Sending ' + label + '…');

      const startedAt = performance.now();
      let offset = 0;
      let lastUiUpdate = 0;
      const dc = activeConn.dataChannel || activeConn._dc || null;

      while (offset < total) {
        if (isCancelled()) return;

        await waitForBackpressure(dc, isCancelled);
        if (isCancelled()) return;

        const sliceBuf = await file.slice(offset, offset + CHUNK).arrayBuffer();
        if (isCancelled()) return;

        activeConn.send({ type: 'chunk', data: sliceBuf });
        offset += sliceBuf.byteLength;

        const now = performance.now();
        if (now - lastUiUpdate > 80 || offset >= total) {
          const elapsedSec = Math.max((now - startedAt) / 1000, 0.001);
          const speed = fmtSpeed(offset / elapsedSec);
          setTunnel('send', calcPct(offset, total), speed);
          lastUiUpdate = now;
        }

        if (!dc || dc.bufferedAmount <= LOW_BUFFERED) {
          await yieldTick();
        }
      }

      if (isCancelled()) return;
      activeConn.send({ type: 'done' });
      inFlight = null;
      arrivals.push(activeConn.deliveries.expect(id, ok => logFile('sent', 'inet', file, ok)));
      setTunnel('send', 100, '');
    }

    if (isCancelled()) return;
    showStatus('send-status', 'live', 'Almost done. Waiting for the receiver to get everything…');
    const arrived = await Promise.all(arrivals);
    if (isCancelled() || arrived.includes(false)) return; // the close handler shows what happened
    sendTransferActive = false;
    const n = files.length;
    showStatus('send-status', 'ok', n > 1 ? 'All ' + n + ' files sent. The receiver can now download them.' : 'File sent. The receiver can now download it.');
    finishTunnel('send');
  } catch (err) {
    if (runId !== inetSendRunId) return;
    sendTransferActive = false;
    showStatus('send-status', 'err', 'Transfer failed. Check the connection and try again.');
  } finally {
    if (inFlight) logFile('sent', 'inet', inFlight, false);
  }
}

// ============================================================
// RECEIVE (INTERNET)
// ============================================================
function onRecvIdInput() {
  setInvalid('recv-id', false);
  document.getElementById('connect-btn').disabled = !document.getElementById('recv-id').value.trim();
}

async function connectToPeer() {
  const id = document.getElementById('recv-id').value.trim();
  if (!id) return;

  if (!peer) {
    peer = createPeerInstance();
    peer.on('error', handlePeerError);
  }

  if (conn) {
    try { conn.close(); } catch(e) {}
    conn = null;
  }

  recvChunks = [];
  recvMeta = null;
  recvSize = 0;
  recvTransferActive = false;
  hideTunnel('recv');

  showStatus('recv-status', 'live', 'Connecting to sender…');

  try {
    await waitForPeerOpen(peer);
  } catch (err) {
    handlePeerError(err);
    return;
  }

  const activeConn = peer.connect(id, { reliable: true });
  conn = activeConn;

  whenReady(activeConn, () => {});
  activeConn.on('open', () => {
    if (conn !== activeConn) return;
    showStatus('recv-status', 'live', 'Connected. Waiting for the file…');
  });

  attachIncomingListeners(activeConn);
}

function buildDownload(listId, chunks, meta, isLocal) {
  const blob = meta && meta.mime ? new Blob(chunks, { type: meta.mime }) : new Blob(chunks);
  const url  = URL.createObjectURL(blob);
  activeObjectUrls.push(url);

  const store = isLocal ? receivedFilesLocal : receivedFilesInet;
  const id = logFile('received', isLocal ? 'local' : 'inet', meta, true, blob);
  store.push({ name: meta.name || 'file', blob, id });
  updateZipBar(isLocal);

  const list = document.getElementById(listId);
  const item = document.createElement('div');
  item.className = 'recv-item';
  item.innerHTML =
    '<span class="recv-icon">' + fileTypeIcon(meta.name) + '</span>' +
    '<div class="recv-meta">' +
      '<div class="recv-name">' + escHtml(meta.name) + '</div>' +
      '<div class="recv-size">' + fmtSize(blob.size) + '</div>' +
    '</div>' +
    '<a class="btn-download" href="' + url + '" download="' + escHtml(meta.name) + '">Save file</a>';
  item.querySelector('.btn-download').addEventListener('click', e => {
    e.preventDefault();
    saveBlob(() => blob, meta.name || 'file', [id]);
  });
  list.appendChild(item);
}

// Save to disk and tell the Recent list where it went.
// Chrome and Edge ask for a folder, which lets Recent find the file later. Others do a normal download.
// getBlob may be async. The save window must open first, while the click still counts.
async function saveBlob(getBlob, name, ids) {
  let handle = null;
  if (window.showSaveFilePicker) {
    try {
      handle = await window.showSaveFilePicker({ suggestedName: name, startIn: 'downloads' });
    } catch (e) {
      if (e.name === 'AbortError') return; // the visitor pressed Cancel
    }
  }
  const blob = await getBlob();
  if (handle) {
    try {
      const out = await handle.createWritable();
      await out.write(blob);
      await out.close();
      Recent.markSaved(ids, handle.name, handle);
      return;
    } catch (e) { /* no permission or disk problem: use a normal download */ }
  }
  const url = URL.createObjectURL(blob);
  activeObjectUrls.push(url);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  Recent.markSaved(ids, name, null);
}

function revokeAllObjectUrls() {
  while (activeObjectUrls.length) {
    const u = activeObjectUrls.pop();
    try { URL.revokeObjectURL(u); } catch(e) {}
  }
}

window.addEventListener('pagehide', revokeAllObjectUrls);

// ============================================================
// CLIENT-SIDE ZIP BUILDER (ZERO-DEPENDENCY STORE ARCHIVE)
// ============================================================
const CRC32_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function deduplicateName(name, used) {
  if (!used.has(name)) { used.add(name); return name; }
  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext  = dot > 0 ? name.slice(dot) : '';
  let n = 2;
  while (used.has(base + ' (' + n + ')' + ext)) n++;
  const unique = base + ' (' + n + ')' + ext;
  used.add(unique);
  return unique;
}

async function buildZipBlob(entries) {
  const enc = new TextEncoder();
  const usedNames = new Set();
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  let centralSize = 0;

  const now = new Date();
  const dosTime = ((now.getHours() & 0x1f) << 11) | ((now.getMinutes() & 0x3f) << 5) | ((now.getSeconds() >> 1) & 0x1f);
  const dosDate = (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) | (((now.getMonth() + 1) & 0x0f) << 5) | (now.getDate() & 0x1f);

  for (const entry of entries) {
    const cleanName = deduplicateName((entry.name || 'file').replace(/[\\/]+/g, '_'), usedNames);
    const nameBytes = enc.encode(cleanName);
    const dataBytes = new Uint8Array(await entry.blob.arrayBuffer());
    const crc = crc32(dataBytes);
    const size = dataBytes.length;

    const lfh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lfh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true);      // method 0: STORE
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    lfh.set(nameBytes, 30);

    const cdh = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cdh.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    cdh.set(nameBytes, 46);

    localParts.push(lfh, dataBytes);
    centralParts.push(cdh);
    offset += lfh.length + size;
    centralSize += cdh.length;
  }

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  return new Blob([...localParts, ...centralParts, eocd], { type: 'application/zip' });
}

function updateZipBar(isLocal) {
  const store = isLocal ? receivedFilesLocal : receivedFilesInet;
  const bar  = document.getElementById(isLocal ? 'local-recv-zip-bar'  : 'recv-zip-bar');
  const info = document.getElementById(isLocal ? 'local-recv-zip-info' : 'recv-zip-info');
  if (!bar || !info) return;
  if (store.length < 2) {
    bar.classList.remove('show');
    return;
  }
  const totalBytes = store.reduce((acc, f) => acc + f.blob.size, 0);
  info.textContent = store.length + ' files ready (' + fmtSize(totalBytes) + ')';
  bar.classList.add('show');
}

async function downloadAllZip(isLocal) {
  const store = isLocal ? receivedFilesLocal : receivedFilesInet;
  const btn = document.getElementById(isLocal ? 'local-recv-zip-btn' : 'recv-zip-btn');
  if (store.length < 2) return;
  const orig = btn ? btn.textContent : '';
  if (btn) { btn.disabled = true; btn.textContent = 'Bundling…'; }
  try {
    await saveBlob(() => buildZipBlob(store), 'coffeeshare-files.zip', store.map(f => f.id));
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = orig; }
  }
}

// ============================================================
// LOCAL SEND (BroadcastChannel, same device same origin)
// ============================================================
function startLocalServer(files) {
  localSendRunId++;
  localChannelId = 'coffeeshare-' + Math.random().toString(36).slice(2, 10);
  setupBC(files.slice());
}

function closeLocalBC() {
  if (!localBC) return;
  const bc = localBC;
  localBC = null;
  bc.deliveries.lost();
  try { bc.close(); } catch(e) {}
}

function sendLocalTexts(bc, texts) {
  const arrivals = texts.map(text => {
    const id = nextSendId();
    bc.postMessage({ type: 'text', id, text, ts: Date.now() });
    return bc.deliveries.expect(id, ok => logText('sent', 'local', text, ok));
  });
  Promise.all(arrivals).then(arrived => {
    if (localBC !== bc || bc.busy) return; // the status row is about the files
    if (arrived.includes(false)) showStatus('local-send-status', 'err', 'The receive tab was closed before the text arrived.');
    else showStatus('local-send-status', 'local-ok', 'Text sent to receive tab.');
  });
}

function setupBC(files) {
  closeLocalBC();
  const bc = new BroadcastChannel(localChannelId);
  localBC = bc;
  localReceiverSeen = false;
  bc.deliveries = makeDeliveries();
  let receiverTab = null;
  bc.busy = null; // the run that is still sending files

  bc.onmessage = evt => {
    const d = evt.data;
    if (d && d.type === 'got') bc.deliveries.got(d.id);
    if (d && d.type === 'bye' && d.tab === receiverTab) {
      bc.deliveries.lost();
      localReceiverSeen = false;
      if (bc.busy !== localSendRunId) return;
      localSendRunId++;
      showStatus('local-send-status', 'err', 'The receive tab was closed before the transfer finished.');
    }
    if (!d || d.type !== 'request') return;
    localReceiverSeen = true;
    receiverTab = d.tab;
    bc.deliveries.answers = !!d.answers;
    const runId = ++localSendRunId;
    showStatus('local-send-status', 'local', 'Receiver connected. Sending…');
    if (localPendingTexts.length || !files.length) sendLocalTexts(bc, localPendingTexts.splice(0));
    if (files.length) {
      bc.busy = runId;
      sendLocalFilesLoop(files, bc, runId).finally(() => { if (bc.busy === runId) bc.busy = null; });
    }
  };

  const receiveLink = location.origin + location.pathname + '?local=' + encodeURIComponent(localChannelId);

  document.getElementById('local-share-link').textContent = receiveLink;
  const step2 = document.getElementById('local-step2');
  step2.style.display = 'flex';
  showStatus('local-send-status', 'local-ok', 'Ready. Open the receive tab to transfer.');
}

async function sendLocalFilesLoop(files, bc, runId) {
  const isCancelled = () => runId !== localSendRunId || localBC !== bc;
  let inFlight = null; // file being sent right now, so a stop can be logged
  const arrivals = [];
  try {
    for (let idx = 0; idx < files.length; idx++) {
      if (isCancelled()) return;

      const file = files[idx];
      const total = file.size;
      const label = files.length > 1 ? '(' + (idx + 1) + '/' + files.length + ') ' + file.name : file.name;

      showTunnel('local-send', label);
      setTunnel('local-send', total === 0 ? 100 : 0, '');
      inFlight = file;
      const id = nextSendId();
      bc.postMessage({
        type: 'meta',
        id,
        name: file.name,
        size: total,
        mime: file.type || '',
        index: idx,
        count: files.length
      });

      const startedAt = performance.now();
      let offset = 0;
      let lastUiUpdate = 0;

      while (offset < total) {
        if (isCancelled()) return;

        const sliceBuf = await file.slice(offset, offset + CHUNK).arrayBuffer();
        if (isCancelled()) return;

        bc.postMessage({ type: 'chunk', data: sliceBuf });
        offset += sliceBuf.byteLength;

        const now = performance.now();
        if (now - lastUiUpdate > 80 || offset >= total) {
          const elapsedSec = Math.max((now - startedAt) / 1000, 0.001);
          setTunnel('local-send', calcPct(offset, total), fmtSpeed(offset / elapsedSec));
          lastUiUpdate = now;
        }
        await yieldTick();
      }

      if (isCancelled()) return;
      bc.postMessage({ type: 'done' });
      inFlight = null;
      arrivals.push(bc.deliveries.expect(id, ok => logFile('sent', 'local', file, ok)));
      setTunnel('local-send', 100, '');
    }

    if (isCancelled()) return;
    showStatus('local-send-status', 'local', 'Almost done. Waiting for the receive tab to get everything…');
    const arrived = await Promise.all(arrivals);
    if (isCancelled() || arrived.includes(false)) return;
    const n = files.length;
    showStatus('local-send-status', 'local-ok', n > 1 ? 'Sent. All ' + n + ' files are ready to download in the receive tab.' : 'Sent. The file is ready to download in the receive tab.');
    finishTunnel('local-send');
  } catch (err) {
    if (isCancelled()) return;
    showStatus('local-send-status', 'err', 'Local transfer failed. Keep both tabs open and try again.');
  } finally {
    if (inFlight) logFile('sent', 'local', inFlight, false);
  }
}

function openLocalReceiveTab() {
  if (!localChannelId) return;
  const receiveLink = location.origin + location.pathname + '?local=' + encodeURIComponent(localChannelId);
  window.open(receiveLink, '_blank');
  showStatus('local-send-status', 'local', 'Receive tab opened. Transfer will start automatically.');
}

function stopLocalServer() {
  localSendRunId++;
  closeLocalBC();
  localChannelId = null;
  const step2 = document.getElementById('local-step2');
  if (step2) step2.style.display = 'none';
}

// ============================================================
// LOCAL RECEIVE
// ============================================================
function handleLocalParam(channelId) {
  switchDir('recv');
  switchMode('local');

  const waitBox = document.getElementById('local-recv-waiting');
  if (waitBox) waitBox.style.display = 'none';

  if (localRecvBC) { try { localRecvBC.close(); } catch(e) {} }
  if (localRecvTimer) { clearTimeout(localRecvTimer); localRecvTimer = null; }

  const bc = new BroadcastChannel(channelId);
  localRecvBC = bc;
  let rChunks = [], rMeta = null, rSize = 0;
  let rStartedAt = 0, lastUiUpdate = 0;
  let heardFromSender = false;
  const tab = Math.random().toString(36).slice(2); // tells the sender which receive tab is talking
  window.addEventListener('pagehide', () => { if (localRecvBC === bc) bc.postMessage({ type: 'bye', tab }); });

  showStatus('local-recv-status', 'local', 'Connecting to sender…');

  bc.onmessage = evt => {
    const d = evt.data;
    if (!d) return;
    heardFromSender = true;
    if (localRecvTimer) { clearTimeout(localRecvTimer); localRecvTimer = null; }

    if (d.type === 'text') {
      buildTextCard('local-recv-list', String(d.text || ''), true);
      if (d.id) bc.postMessage({ type: 'got', id: d.id });
      logText('received', 'local', String(d.text || ''));
      showStatus('local-recv-status', 'local-ok', 'Text received below.');
      return;
    }

    if (d.type === 'meta') {
      rMeta = d; rChunks = []; rSize = 0;
      rStartedAt = performance.now();
      lastUiUpdate = 0;
      const tag = (typeof d.count === 'number' && d.count > 1) ? '(' + (d.index + 1) + '/' + d.count + ') ' : '';
      showStatus('local-recv-status', 'local', 'Receiving ' + tag + d.name + '…');
      showTunnel('local-recv', tag + d.name);
      setTunnel('local-recv', d.size === 0 ? 100 : 0, '');
    } else if (d.type === 'chunk') {
      if (!rMeta) return;
      rChunks.push(d.data);
      rSize += chunkByteLength(d.data);
      const now = performance.now();
      if (now - lastUiUpdate > 80 || rSize >= rMeta.size) {
        const elapsedSec = Math.max((now - rStartedAt) / 1000, 0.001);
        setTunnel('local-recv', calcPct(rSize, rMeta.size), fmtSpeed(rSize / elapsedSec));
        lastUiUpdate = now;
      }
    } else if (d.type === 'done') {
      if (!rMeta) return;
      const isLast = !(typeof rMeta.count === 'number') || rMeta.index >= rMeta.count - 1;
      showStatus('local-recv-status', 'local-ok', isLast ? 'Done. Tap Save file to download.' : rMeta.name + ' ready. Receiving the next file…');
      buildDownload('local-recv-list', rChunks, rMeta, true);
      if (rMeta.id) bc.postMessage({ type: 'got', id: rMeta.id });
      rChunks = [];
      rMeta = null;
      rSize = 0;
      setTunnel('local-recv', 100, '');
      if (isLast) finishTunnel('local-recv');
    }
  };

  setTimeout(() => {
    if (localRecvBC === bc) bc.postMessage({ type: 'request', tab, answers: true });
  }, 400);

  localRecvTimer = setTimeout(() => {
    if (!heardFromSender && localRecvBC === bc) {
      showStatus('local-recv-status', 'err', 'Sender tab not found. Open this link in the same browser while the sender tab is still open.');
    }
  }, 6000);
}

// ============================================================
// TUNNEL BAR HELPERS
// ============================================================
const TUNNEL_IDS = {
  'send':       { tunnel: 'send-tunnel',       fill: 'send-tunnel-fill',  label: 'send-tunnel-label',  name: 'send-tunnel-name',  pct: 'send-tunnel-pct' },
  'recv':       { tunnel: 'recv-tunnel',       fill: 'recv-tunnel-fill',  label: 'recv-tunnel-label',  name: 'recv-tunnel-name',  pct: 'recv-tunnel-pct' },
  'local-send': { tunnel: 'local-send-tunnel', fill: 'local-send-fill',   label: 'local-send-label',   name: 'local-send-name',   pct: 'local-send-pct' },
  'local-recv': { tunnel: 'local-recv-tunnel', fill: 'local-recv-fill',   label: 'local-recv-label',   name: 'local-recv-name',   pct: 'local-recv-pct-text' }
};

function showTunnel(key, fileName) {
  const ids = TUNNEL_IDS[key];
  if (!ids) return;
  const tunnelEl = document.getElementById(ids.tunnel);
  const labelEl  = document.getElementById(ids.label);
  const nameEl   = document.getElementById(ids.name);
  if (tunnelEl) {
    tunnelEl.classList.remove('done');
    tunnelEl.classList.add('show');
    tunnelEl.classList.add('active');
  }
  if (labelEl)  labelEl.classList.add('show');
  if (nameEl)   nameEl.textContent = fileName;
}

function hideTunnel(key) {
  const ids = TUNNEL_IDS[key];
  if (!ids) return;
  const tunnelEl = document.getElementById(ids.tunnel);
  const labelEl  = document.getElementById(ids.label);
  const fillEl   = document.getElementById(ids.fill);
  const pctEl    = document.getElementById(ids.pct);
  if (tunnelEl) {
    tunnelEl.classList.remove('show');
    tunnelEl.classList.remove('active');
  }
  if (fillEl)   fillEl.style.width = '0%';
  if (labelEl)  labelEl.classList.remove('show');
  if (pctEl)    pctEl.textContent = '';
}

// The whole transfer is finished: the bar turns green and the status dot gives off a small burst.
function finishTunnel(key) {
  document.getElementById(TUNNEL_IDS[key].tunnel).classList.add('done');
  Motion.burst(document.querySelector('#' + key + '-status .status-dot'));
}

function setTunnel(key, pct, speedText) {
  const ids = TUNNEL_IDS[key];
  if (!ids) return;
  const tunnelEl = document.getElementById(ids.tunnel);
  const fillEl = document.getElementById(ids.fill);
  const pctEl  = document.getElementById(ids.pct);
  if (tunnelEl) tunnelEl.classList.toggle('active', pct < 100);
  if (fillEl) fillEl.style.width = pct + '%';
  if (pctEl)  pctEl.textContent  = speedText ? pct + '% · ' + speedText : pct + '%';
}

// ============================================================
// STATUS HELPER
// ============================================================
function showStatus(rowId, dotState, text) {
  const row = document.getElementById(rowId);
  if (!row) return;
  row.querySelector('.status-dot').className = 'status-dot ' + dotState;
  row.querySelector('.status-text').textContent = text;
}

// ============================================================
// URL PARAMS + KEYBOARD SHORTCUTS
// ============================================================
function checkUrlParams() {
  const p = new URLSearchParams(location.search);
  const rid   = p.get('rid');
  const sid   = p.get('sid');
  const local = p.get('local');

  if (sid) {
    connectToPushTarget(sid);
    return;
  }

  if (rid) {
    switchDir('recv');
    document.getElementById('recv-id').value = rid;
    onRecvIdInput();
  }

  if (local) {
    handleLocalParam(local);
  }
}

function bindEnterShortcuts() {
  const customInput = document.getElementById('custom-id-input');
  if (customInput) {
    customInput.addEventListener('keydown', e => {
      if (e.key === 'Enter') applyCustomId();
    });
  }
  const recvInput = document.getElementById('recv-id');
  if (recvInput) {
    recvInput.addEventListener('keydown', e => {
      if (e.key === 'Enter' && recvInput.value.trim()) connectToPeer();
    });
  }
  ['inet', 'local'].forEach(mode => {
    const ta = document.getElementById(mode + '-text-input');
    if (ta) {
      ta.addEventListener('keydown', e => {
        if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && ta.value.trim()) {
          e.preventDefault();
          sendTextItem(mode);
        }
      });
    }
  });
}

// ============================================================
// HELPERS
// ============================================================
function fmtSize(b) {
  if (b < 1024)       return b + ' B';
  if (b < 1048576)    return (b / 1024).toFixed(1) + ' KB';
  if (b < 1073741824) return (b / 1048576).toFixed(1) + ' MB';
  return (b / 1073741824).toFixed(2) + ' GB';
}

const FILE_OUTLINE = '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/>';
const FILE_INNER = {
  image:   '<circle cx="10" cy="13" r="1.3"/><path d="m8.5 18 2.5-2.5 2 2 3.5-3.5 2.5 2.5"/>',
  video:   '<path d="m10.5 12.5 4 2.25-4 2.25z"/>',
  audio:   '<circle cx="9.5" cy="18" r="1.6"/><path d="M11 18V9.5l5-1v7"/>',
  archive: '<line x1="12" y1="9" x2="12" y2="10.5"/><line x1="12" y1="12" x2="12" y2="13.5"/><line x1="12" y1="15" x2="12" y2="16.5"/>',
  doc:     '<line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="16.5" x2="16" y2="16.5"/><line x1="8" y1="9.5" x2="10.5" y2="9.5"/>',
  sheet:   '<line x1="8" y1="11.5" x2="16" y2="11.5"/><line x1="8" y1="15.5" x2="16" y2="15.5"/><line x1="11.3" y1="9.5" x2="11.3" y2="19"/>',
  slide:   '<rect x="7.5" y="14.5" width="2" height="3.5"/><rect x="11" y="11.5" width="2" height="6.5"/><rect x="14.5" y="9.5" width="2" height="8.5"/>',
  code:    '<polyline points="9 12.5 7 14.5 9 16.5"/><polyline points="15 12.5 17 14.5 15 16.5"/>',
  generic: '<line x1="8" y1="13" x2="14" y2="13"/><line x1="8" y1="16.5" x2="12" y2="16.5"/>'
};

function fileTypeIcon(name) {
  const ext = (name.split('.').pop() || '').toLowerCase();
  const map = {
    pdf: 'doc',
    jpg: 'image', jpeg: 'image', png: 'image', gif: 'image', webp: 'image', svg: 'image',
    mp4: 'video', mov: 'video', avi: 'video', mkv: 'video',
    mp3: 'audio', wav: 'audio', flac: 'audio',
    zip: 'archive', rar: 'archive', gz: 'archive', tar: 'archive',
    doc: 'doc', docx: 'doc', txt: 'doc', md: 'doc',
    xls: 'sheet', xlsx: 'sheet',
    ppt: 'slide', pptx: 'slide',
    js: 'code', ts: 'code', py: 'code', html: 'code', css: 'code', json: 'code'
  };
  const kind = map[ext] || 'generic';
  return '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + FILE_OUTLINE + FILE_INNER[kind] + '</svg>';
}

const ICON_X = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="M6 6l12 12"/></svg>';

function escHtml(s) {
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

// ============================================================
// BOOT
// ============================================================
function boot() {
  bindEnterShortcuts();
  bindRovingFocus();
  bindFilePickers();
  Recent.init();
  updateSubPanels();
  initPeer();
  checkUrlParams();
  if (location.hash === '#recent') switchDir('recent');
  window.addEventListener('hashchange', () => {
    if (location.hash === '#recent') switchDir('recent');
    else if (currentDir === 'recent') switchDir('send'); // browser Back button
  });
  // Header and footer links: also bring the list into view, wherever the page is scrolled.
  document.querySelectorAll('[data-show-recent]').forEach(link => {
    link.addEventListener('click', e => {
      if (e.metaKey || e.ctrlKey || e.shiftKey) return; // opening in a new tab
      e.preventDefault();
      if (location.hash !== '#recent') history.pushState(null, '', '#recent');
      switchDir('recent');
      document.querySelector('.dir-tabs').scrollIntoView({ block: 'start' });
      document.getElementById('recent-title').focus({ preventScroll: true });
    });
  });
}

boot();
