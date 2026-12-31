// Recent transfers: a log kept in this browser only.
// Saves name, size, time, direction and result. Never saves file data or message text.
// Uses fmtSize, fileTypeIcon and ICON_X from index.html.
const Recent = (() => {
  const KEY = 'coffeeshare-recent';
  const MAX = 100;

  const ICONS = {
    text: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>'
  };

  let memory = [];        // used when the browser blocks storage
  let filter = 'all';     // 'all' | 'sent' | 'received'
  let removed = [];       // last removal, kept so it can be undone

  const $ = (id) => document.getElementById(id);

  function load() {
    try {
      const list = JSON.parse(localStorage.getItem(KEY) || '[]');
      return Array.isArray(list) ? list.filter((t) => t && t.id && Number.isFinite(t.at)) : [];
    } catch (e) {
      return memory;
    }
  }

  function save(list) {
    memory = list.slice(0, MAX);
    try { localStorage.setItem(KEY, JSON.stringify(memory)); } catch (e) {}
    render();
  }

  // entry: { dir: 'sent'|'received', kind: 'file'|'text'|'link', name, size, mode: 'inet'|'local', ok }
  function add(entry) {
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    save([{ id, at: Date.now(), ...entry }, ...load()]);
  }

  function remove(ids) {
    const list = load();
    removed = list.filter((t) => ids.includes(t.id));
    save(list.filter((t) => !ids.includes(t.id)));
    $('recent-undo').focus();
  }

  function undo() {
    const list = load().concat(removed).sort((a, b) => b.at - a.at);
    removed = [];
    save(list);
    $('recent-title').focus();
  }

  function setFilter(next) {
    filter = next;
    render();
  }

  function dayLabel(at) {
    const day = new Date(at);
    const today = new Date();
    const yesterday = new Date();
    yesterday.setDate(today.getDate() - 1);
    if (day.toDateString() === today.toDateString()) return 'Today';
    if (day.toDateString() === yesterday.toDateString()) return 'Yesterday';
    const opts = { weekday: 'short', day: 'numeric', month: 'short' };
    if (day.getFullYear() !== today.getFullYear()) opts.year = 'numeric';
    return new Intl.DateTimeFormat(undefined, opts).format(day);
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function row(t) {
    const li = el('li', 'recent-item');
    const isFile = t.kind === 'file';
    const name = isFile ? String(t.name || 'file') : (t.kind === 'link' ? 'Link' : 'Text');

    const icon = el('span', 'recent-icon');
    icon.innerHTML = isFile
      ? fileTypeIcon(name)
      : '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICONS[t.kind] || ICONS.text) + '</svg>';

    const info = el('div', 'recent-info');
    const title = el('div', 'recent-name', name);
    title.title = name;
    if (isFile) title.translate = false;

    const meta = el('div', 'recent-meta');
    const size = isFile ? fmtSize(t.size) : t.size + (t.size === 1 ? ' char' : ' chars');
    const verb = t.dir === 'sent' ? 'Sent' : 'Received';
    meta.append(
      t.ok ? verb : el('span', 'recent-stopped', t.dir === 'sent' ? 'Send stopped' : 'Receive stopped'),
      ' · ' + size + ' · ' + (t.mode === 'local' ? 'Local' : 'Internet')
    );
    info.append(title, meta);

    const when = new Date(t.at);
    const time = el('time', 'recent-time', new Intl.DateTimeFormat(undefined, { timeStyle: 'short' }).format(when));
    time.dateTime = when.toISOString();

    const del = el('button', 'file-remove');
    del.type = 'button';
    del.innerHTML = ICON_X;
    del.setAttribute('aria-label', 'Remove ' + name + ' from history');
    del.onclick = () => remove([t.id]);

    li.append(icon, info, time, del);
    return li;
  }

  function render() {
    const all = load();
    const shown = filter === 'all' ? all : all.filter((t) => t.dir === filter);

    document.querySelectorAll('[data-recent-filter]').forEach((btn) => {
      const on = btn.dataset.recentFilter === filter;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-pressed', String(on));
    });

    $('recent-toolbar').hidden = !all.length;
    $('recent-empty').hidden = !!all.length;
    $('recent-none').hidden = !all.length || !!shown.length;
    $('recent-none').textContent = filter === 'sent' ? 'Nothing sent yet.' : 'Nothing received yet.';

    $('recent-undo-row').hidden = !removed.length;
    $('recent-undo-text').textContent = removed.length
      ? removed.length + (removed.length === 1 ? ' transfer removed.' : ' transfers removed.')
      : '';

    const groups = $('recent-groups');
    groups.textContent = '';
    let label = null;
    let ul = null;
    shown.forEach((t) => {
      const next = dayLabel(t.at);
      if (next !== label) {
        label = next;
        ul = el('ul', 'recent-list');
        const section = el('section', 'recent-group');
        section.append(el('h3', 'recent-day', label), ul);
        groups.append(section);
      }
      ul.append(row(t));
    });
  }

  // Called each time the Recent tab opens.
  function open() {
    removed = [];
    render();
  }

  function init() {
    document.querySelectorAll('[data-recent-filter]').forEach((btn) => {
      btn.addEventListener('click', () => setFilter(btn.dataset.recentFilter));
    });
    $('recent-clear').addEventListener('click', () => remove(load().map((t) => t.id)));
    $('recent-undo').addEventListener('click', undo);
    // Another tab added or removed something.
    window.addEventListener('storage', (e) => {
      if (e.key === KEY || e.key === null) render();
    });
    render();
  }

  return { add, open, init };
})();
