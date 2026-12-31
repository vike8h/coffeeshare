// Recent transfers. The list (name, size, direction, time, link address) is kept in this browser.
// File contents and plain text stay in memory only, so they are gone when the tab closes.
const RECENT_KEY = 'coffeeshare.recent';
const RECENT_MAX = 10;
const recentHeld = new Map(); // id -> { blob, url } or { text }

// Only these types are opened in a tab. A blob URL runs with this site's origin, so anything
// that can execute script (HTML, SVG, XML) must never be opened with its own type.
const RECENT_VIEWABLE = /^(image\/(png|jpeg|gif|webp|avif|bmp)|application\/pdf|(audio|video)\/[\w.+-]+)$/;
const RECENT_TEXTUAL = /\.(txt|md|csv|json|log|js|ts|py|html?|css|xml|ya?ml|svg)$/i;

function recentRead() {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY));
    return Array.isArray(list) ? list.filter(x => x && typeof x.name === 'string') : [];
  } catch (e) {
    return [];
  }
}

function recentSave(entry, held) {
  entry.id = Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  entry.ts = Date.now();
  if (held) recentHeld.set(entry.id, held);
  try {
    const list = [entry, ...recentRead()];
    list.slice(RECENT_MAX).forEach(x => recentRelease(x.id));
    localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, RECENT_MAX)));
  } catch (e) {
    return; // Storage blocked or full: the transfer itself must not be affected.
  }
  recentRender();
}

function recentAddFile(dir, blob, name) {
  recentSave({ kind: 'file', dir, name, size: blob.size }, { blob });
}

function recentAddText(dir, text) {
  const link = extractSafeHttpUrl(text);
  if (link) recentSave({ kind: 'link', dir, name: link });
  else recentSave({ kind: 'text', dir, name: 'Text message', size: text.length }, { text });
}

function recentRelease(id) {
  const held = recentHeld.get(id);
  if (held && held.url) URL.revokeObjectURL(held.url);
  recentHeld.delete(id);
}

function recentClear() {
  [...recentHeld.keys()].forEach(recentRelease);
  try { localStorage.removeItem(RECENT_KEY); } catch (e) {}
  recentRender();
}

function recentEl(tag, className, text) {
  const el = document.createElement(tag);
  el.className = className;
  if (text) el.textContent = text;
  return el;
}

function recentButton(label, onClick) {
  const b = recentEl('button', 'recent-btn', label);
  b.type = 'button';
  b.addEventListener('click', () => onClick(b));
  return b;
}

function recentLink(label, href) {
  const a = recentEl('a', 'recent-btn', label);
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  return a;
}

function recentCopy(button, write) {
  const label = button.textContent;
  const done = msg => {
    button.textContent = msg;
    setTimeout(() => { button.textContent = label; }, 1500);
  };
  Promise.resolve().then(write).then(() => done('Copied'), () => done('Could not copy'));
}

async function recentAsPng(blob) {
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext('2d').drawImage(bitmap, 0, 0);
  return new Promise((ok, fail) => canvas.toBlob(b => (b ? ok(b) : fail(new Error('no image'))), 'image/png'));
}

function recentFileActions(x, held) {
  const copyName = () => recentButton('Copy name', b => recentCopy(b, () => navigator.clipboard.writeText(x.name)));
  if (!held) return [copyName()];

  const blob = held.blob;
  const textual = blob.type.startsWith('text/') || RECENT_TEXTUAL.test(x.name);
  const viewType = textual ? 'text/plain;charset=utf-8' : (RECENT_VIEWABLE.test(blob.type) ? blob.type : '');
  if (!held.url) held.url = URL.createObjectURL(new Blob([blob], { type: viewType || 'application/octet-stream' }));

  const open = recentLink(viewType ? 'Open' : 'Save', held.url);
  if (!viewType) open.download = x.name;

  if (textual && blob.size <= 1024 * 1024) {
    return [open, recentButton('Copy', b => recentCopy(b, async () => navigator.clipboard.writeText(await blob.text())))];
  }
  if (/^image\/(png|jpeg|webp)$/.test(blob.type)) {
    // The ClipboardItem gets a promise so the copy still counts as part of the tap (Safari).
    return [open, recentButton('Copy', b => recentCopy(b, () => navigator.clipboard.write([new ClipboardItem({ 'image/png': recentAsPng(blob) })])))];
  }
  return [open, copyName()];
}

function recentRender() {
  const box = document.getElementById('recent');
  const ul = document.getElementById('recent-list');
  if (!box || !ul) return;
  const list = recentRead();
  box.hidden = !list.length;
  ul.textContent = '';

  for (const x of list) {
    const held = recentHeld.get(x.id);
    const li = document.createElement('li');
    const info = recentEl('div', 'recent-info');
    const when = new Date(x.ts).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    const size = x.kind === 'link' ? 'Link' : x.kind === 'text' ? (Number(x.size) || 0) + ' chars' : fmtSize(Number(x.size) || 0);
    info.append(
      recentEl('span', 'recent-name', x.name),
      recentEl('span', 'recent-meta', (x.dir === 'sent' ? 'Sent ' : 'Received ') + when + ', ' + size)
    );
    const actions = recentEl('div', 'recent-actions');
    li.append(info, actions);

    if (x.kind === 'link') {
      // Re-check: localStorage can be edited, and only http(s) may become a clickable link.
      const href = extractSafeHttpUrl(x.name);
      if (href) actions.append(recentLink('Open', href));
      actions.append(recentButton('Copy', b => recentCopy(b, () => navigator.clipboard.writeText(x.name))));
    } else if (x.kind === 'text') {
      if (held) {
        const body = recentEl('p', 'recent-text', held.text);
        body.hidden = true;
        actions.append(
          recentButton('Open', b => { body.hidden = !body.hidden; b.textContent = body.hidden ? 'Open' : 'Close'; }),
          recentButton('Copy', b => recentCopy(b, () => navigator.clipboard.writeText(held.text)))
        );
        li.append(body);
      }
    } else {
      actions.append(...recentFileActions(x, held));
    }
    ul.appendChild(li);
  }
}

window.addEventListener('storage', recentRender);
window.addEventListener('DOMContentLoaded', recentRender);
