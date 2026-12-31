// Recent transfers: a log kept in this browser only.
// Saves name, size, time, direction and result. Never saves file data or message text.
// Where the browser allows it (Chrome, Edge), it also keeps a file handle: a pointer to the
// file on disk, not a copy, so the Find button can open the right folder later.
// Uses fmtSize, fileTypeIcon, ICON_X, saveBlob and fallbackCopy from app.js.
const Recent = (() => {
  const KEY = 'coffeeshare-recent';
  const SEEN_KEY = 'coffeeshare-recent-seen';
  const MAX = 100;

  const ICONS = {
    text: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>'
  };

  let isOpen = false;
  let seenAt = 0;         // when the Recent tab was last open
  let memory = [];        // used when the browser blocks storage
  let filter = 'all';     // 'all' | 'sent' | 'received'
  let removed = [];       // last removal, kept so it can be undone

  let selecting = false;  // Select mode
  let picked = new Set(); // ids selected in that mode, in the order they were picked

  let openId = null;      // row whose Find panel is open
  let note = '';          // result message inside that panel
  let handles = new Map(); // id -> FileSystemFileHandle, mirrored in IndexedDB
  const live = new Map();  // id -> File or Blob, only while this tab is open

  // A blob page runs with this site's rights, so only open types that cannot run scripts.
  const SAFE_TO_OPEN = /^(image\/(png|jpeg|gif|webp|avif|bmp)|video\/[\w.+-]+|audio\/[\w.+-]+|application\/pdf|text\/plain)$/;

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

  // ---------- file handles (IndexedDB, because localStorage cannot hold them)
  // Chrome and Edge 153 crash the whole browser when a private window reads a stored handle.
  // 152 and 154 are fine. A page cannot tell if it is private, so 153 keeps handles in memory only.
  const CAN_STORE_HANDLES = !/Chrome\/153\./.test(navigator.userAgent);

  function withStore(mode, run) {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open('coffeeshare', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('handles');
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('handles', mode);
        const result = run(tx.objectStore('handles'));
        tx.oncomplete = () => { db.close(); resolve(result); };
        tx.onabort = tx.onerror = () => { db.close(); reject(tx.error); };
      };
    });
  }

  async function loadHandles() {
    if (!CAN_STORE_HANDLES) return;
    try {
      const found = new Map();
      await withStore('readonly', (store) => {
        store.openCursor().onsuccess = (e) => {
          const cur = e.target.result;
          if (cur) { found.set(cur.key, cur.value); cur.continue(); }
        };
      });
      // Forget handles whose row is gone. Rows that can still be undone are kept.
      const keep = new Set(load().concat(removed).map((t) => t.id));
      const stale = [...found.keys()].filter((id) => !keep.has(id));
      if (stale.length) {
        await withStore('readwrite', (store) => stale.forEach((id) => store.delete(id)));
        stale.forEach((id) => found.delete(id));
      }
      handles = found;
      render();
    } catch (e) { /* storage blocked: Find still shows the plain help text */ }
  }

  function setHandle(id, handle) {
    handles.set(id, handle);
    if (!CAN_STORE_HANDLES) return;
    withStore('readwrite', (store) => store.put(handle, id)).catch(() => {});
  }

  // Called after a received file (or a zip holding it) was saved. handle is null for a normal download.
  function markSaved(ids, name, handle) {
    if (handle) ids.forEach((id) => setHandle(id, handle));
    save(load().map((t) => (ids.includes(t.id) ? { ...t, savedAs: name } : t)));
  }

  // entry: { dir: 'sent'|'received', kind: 'file'|'text'|'link', name, size, mode: 'inet'|'local', ok }
  // blob and handle are optional and are never written to the list itself.
  function add(entry, blob, handle) {
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    if (blob) live.set(id, blob);
    save([{ id, at: Date.now(), ...entry }, ...load()]);
    if (handle) setHandle(id, handle);
    return id;
  }

  function remove(ids) {
    const list = load();
    selecting = false;
    picked.clear();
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

  function rowIcon(t) {
    const icon = el('span', 'recent-icon');
    icon.innerHTML = t.kind === 'file'
      ? fileTypeIcon(String(t.name || 'file'))
      : '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICONS[t.kind] || ICONS.text) + '</svg>';
    return icon;
  }

  function row(t) {
    const li = el('li', 'recent-item');
    li.dataset.id = t.id;
    // In Select mode the whole row is the label of its checkbox.
    const line = el(selecting ? 'label' : 'div', 'recent-row');
    li.append(line);
    const isFile = t.kind === 'file';
    const name = isFile ? String(t.name || 'file') : (t.kind === 'link' ? 'Link' : 'Text');

    const icon = rowIcon(t);

    const info = el('div', 'recent-info');
    const title = el('div', 'recent-name', name);
    title.title = name;
    if (isFile) title.translate = false;

    const when = new Date(t.at);
    const time = el('time', '', new Intl.DateTimeFormat(undefined, { timeStyle: 'short' }).format(when));
    time.dateTime = when.toISOString();

    const meta = el('div', 'recent-meta');
    const size = isFile ? fmtSize(t.size) : t.size + (t.size === 1 ? ' char' : ' chars');
    const verb = t.dir === 'sent' ? 'Sent' : 'Received';
    meta.append(
      t.ok ? verb : el('span', 'recent-stopped', t.dir === 'sent' ? 'Send stopped' : 'Receive stopped'),
      ' · ' + size + ' · ' + (t.mode === 'local' ? 'Local' : 'Internet') + ' · ',
      time
    );
    info.append(title, meta);

    if (selecting) {
      const check = el('input', 'recent-check');
      check.type = 'checkbox';
      check.checked = picked.has(t.id);
      check.dataset.key = 'pick-' + t.id;
      check.onchange = () => {
        if (check.checked) picked.add(t.id);
        else picked.delete(t.id);
        renderBar(load());
      };
      line.append(check, icon, info);
      return li;
    }
    Motion.swipe(li, line, () => remove([t.id]));

    const del = el('button', 'file-remove');
    del.type = 'button';
    del.dataset.key = 'del-' + t.id;
    del.innerHTML = ICON_X;
    del.setAttribute('aria-label', 'Remove ' + name + ' from history');
    del.onclick = () => remove([t.id]);

    line.append(icon, info);
    // A stopped download left no file behind, so there is nothing to find.
    if (isFile && (t.ok || t.dir === 'sent')) {
      const isOpen = openId === t.id;
      const find = button('Find', 'find-' + t.id, () => {
        openId = isOpen ? null : t.id;
        note = '';
        render();
      });
      find.setAttribute('aria-expanded', String(isOpen));
      find.setAttribute('aria-label', 'Find ' + name);
      line.append(find, del);
      if (isOpen) line.append(findPanel(t, name));
    } else {
      line.append(del);
    }
    return li;
  }

  function button(label, key, onClick) {
    const btn = el('button', 'btn-find', label);
    btn.type = 'button';
    btn.dataset.key = key;
    btn.onclick = onClick;
    return btn;
  }

  function say(text) {
    note = text;
    render();
  }

  function helpText(t, handle, blob) {
    if (t.dir === 'sent') {
      return handle
        ? 'This is the file you picked on this device.'
        : 'This browser does not tell us which folder you picked it from. Copy the name and search for it on your device.';
    }
    if (t.savedAs) {
      const where = t.savedAs === t.name ? 'Saved' : 'Saved as “' + t.savedAs + '”';
      return handle
        ? where + ' in the folder you chose.'
        : where + '. If you did not choose another folder, look in your Downloads folder.';
    }
    if (blob) return 'You have not saved this file yet. Save it before you close this tab.';
    return 'We have no record of this file being saved. If you did save it, look in your Downloads folder. If not, ask the sender to send it again.';
  }

  function findPanel(t, name) {
    const handle = handles.get(t.id);
    const blob = live.get(t.id);
    const searchName = t.savedAs || name;
    const panel = el('div', 'recent-find');
    const actions = el('div', 'recent-find-actions');
    const canShow = handle && window.showOpenFilePicker;
    panel.append(el('p', '', helpText(t, handle, blob)));

    if (canShow) {
      actions.append(button('Show folder', 'show-' + t.id, async () => {
        try {
          await window.showOpenFilePicker({ startIn: handle });
        } catch (e) {
          if (e.name !== 'AbortError') say('Could not open the folder. The file may have been moved or deleted.');
        }
      }));
    }
    if (blob && t.dir === 'received') {
      actions.append(button(t.savedAs ? 'Save again' : 'Save file', 'save-' + t.id, () => saveBlob(() => blob, name, [t.id])));
    }
    // A handle can point to a zip, which cannot be opened here. openFile checks the type.
    if (blob ? SAFE_TO_OPEN.test(blob.type) : (handle && handle.name === name)) {
      actions.append(button('Open', 'open-' + t.id, () => openFile(handle, blob)));
    }
    actions.append(button('Copy name', 'copy-' + t.id, () => {
      const done = () => say('Name copied.');
      if (navigator.clipboard) navigator.clipboard.writeText(searchName).then(done, () => fallbackCopy(searchName, done));
      else fallbackCopy(searchName, done);
    }));

    if (canShow) panel.append(el('p', 'recent-find-tip', 'Show folder opens a file window at the right place. Close it when you are done.'));
    const status = el('p', 'recent-find-note', note);
    status.setAttribute('role', 'status');
    status.hidden = !note;
    panel.append(actions, status);
    return panel;
  }

  async function openFile(handle, blob) {
    let file = blob;
    if (!file) {
      try {
        if (await handle.requestPermission({ mode: 'read' }) !== 'granted') {
          say('Permission was not given, so the file was not opened.');
          return;
        }
        file = await handle.getFile();
      } catch (e) {
        say('File not found. It may have been moved, renamed or deleted.');
        return;
      }
    }
    if (!SAFE_TO_OPEN.test(file.type)) {
      say('This type of file cannot be opened in the browser. Use Show folder and open it from there.');
      return;
    }
    const url = URL.createObjectURL(file);
    const a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  function markSeen() {
    seenAt = Date.now();
    try { localStorage.setItem(SEEN_KEY, String(seenAt)); } catch (e) {}
  }

  function renderBadge(all) {
    try { seenAt = Number(localStorage.getItem(SEEN_KEY)) || seenAt; } catch (e) {}
    const count = all.filter((t) => t.at > seenAt).length;
    const badge = $('recent-badge');
    badge.hidden = !count;
    badge.textContent = count > 9 ? '9+' : String(count);
    const tab = $('tab-recent');
    if (count) tab.setAttribute('aria-label', 'Recent, ' + count + ' new');
    else tab.removeAttribute('aria-label');
  }

  // The bar that floats over the page while rows are selected, with a small stack of their icons.
  function renderBar(all) {
    const rows = [...picked].map((id) => all.find((t) => t.id === id));
    const stack = $('recent-stack');
    const had = new Set([...stack.children].map((n) => n.dataset.id));
    const isNew = $('recent-bar').hidden;
    $('recent-bar').hidden = !rows.length;
    $('recent-bar-count').textContent = rows.length ? rows.length + ' selected' : '';
    stack.replaceChildren(...rows.slice(-3).map((t) => {
      const icon = rowIcon(t);
      icon.dataset.id = t.id;
      return icon;
    }));
    const top = stack.lastElementChild;
    if (top && !isNew && !had.has(top.dataset.id)) Motion.pop(top);
  }

  function setSelecting(on) {
    selecting = on;
    picked.clear();
    openId = null;
    render();
  }

  function render() {
    const all = load();
    if (isOpen) markSeen();
    renderBadge(all);
    const shown = filter === 'all' ? all : all.filter((t) => t.dir === filter);
    if (!all.length) selecting = false;
    // Never keep a row selected that the visitor cannot see.
    picked = new Set([...picked].filter((id) => selecting && shown.some((t) => t.id === id)));
    $('recent-select').textContent = selecting ? 'Done' : 'Select';
    $('recent-select').setAttribute('aria-pressed', String(selecting));
    renderBar(all);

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
    const settle = isOpen ? Motion.keepPlaces(() => groups.querySelectorAll('.recent-item')) : () => {};
    const focused = groups.contains(document.activeElement) ? document.activeElement.dataset.key : null;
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
    // Rows are rebuilt, so put keyboard focus back where it was.
    const again = focused && groups.querySelector('[data-key="' + focused + '"]');
    if (again) again.focus();
    settle();
  }

  // Called each time the Recent tab opens.
  function open() {
    removed = [];
    openId = null;
    note = '';
    render();
    isOpen = true;
    markSeen();
    renderBadge(load());
    loadHandles();
  }

  function close() {
    isOpen = false;
    if (selecting) setSelecting(false);
  }

  function init() {
    document.querySelectorAll('[data-recent-filter]').forEach((btn) => {
      btn.addEventListener('click', () => setFilter(btn.dataset.recentFilter));
    });
    const clear = $('recent-clear');
    let hint = 0;
    Motion.hold(clear, () => {
      clear.textContent = 'Clear all';
      remove(load().map((t) => t.id));
    }, () => {
      clear.textContent = 'Hold to clear';
      clearTimeout(hint);
      hint = setTimeout(() => { clear.textContent = 'Clear all'; }, 2000);
    });
    $('recent-select').addEventListener('click', () => setSelecting(!selecting));
    $('recent-pick-all').addEventListener('click', () => {
      load().filter((t) => filter === 'all' || t.dir === filter).forEach((t) => picked.add(t.id));
      render();
    });
    $('recent-remove-picked').addEventListener('click', () => remove([...picked]));
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !selecting) return;
      setSelecting(false);
      $('recent-select').focus();
    });
    $('recent-undo').addEventListener('click', undo);
    // Another tab added or removed something.
    window.addEventListener('storage', (e) => {
      if (e.key === KEY || e.key === null) { render(); loadHandles(); }
      else if (e.key === SEEN_KEY) renderBadge(load());
    });
    render();
    loadHandles();
  }

  return { add, markSaved, open, close, init };
})();
