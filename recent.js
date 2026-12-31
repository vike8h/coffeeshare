// Recent transfers: file name, size, direction and time, kept only in this browser.
// File contents and Text / Link messages are never saved.
const RECENT_KEY = 'coffeeshare.recent';
const RECENT_MAX = 10;

function recentRead() {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY));
    return Array.isArray(list) ? list.filter(x => x && typeof x.name === 'string') : [];
  } catch (e) {
    return [];
  }
}

function recentAdd(dir, name, size) {
  try {
    const list = [{ dir, name, size, ts: Date.now() }, ...recentRead()].slice(0, RECENT_MAX);
    localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  } catch (e) {
    return; // Storage blocked or full: the transfer itself must not be affected.
  }
  recentRender();
}

function recentClear() {
  try { localStorage.removeItem(RECENT_KEY); } catch (e) {}
  recentRender();
}

function recentRender() {
  const box = document.getElementById('recent');
  const ul = document.getElementById('recent-list');
  if (!box || !ul) return;
  const list = recentRead();
  box.hidden = !list.length;
  ul.textContent = '';
  for (const x of list) {
    const li = document.createElement('li');
    const name = document.createElement('span');
    name.className = 'recent-name';
    name.textContent = x.name;
    const meta = document.createElement('span');
    meta.className = 'recent-meta';
    const when = new Date(x.ts).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    meta.textContent = [x.dir === 'sent' ? 'Sent' : 'Received', fmtSize(Number(x.size) || 0), when].join(' · ');
    li.append(name, meta);
    ul.appendChild(li);
  }
}

window.addEventListener('storage', recentRender);
window.addEventListener('DOMContentLoaded', recentRender);
