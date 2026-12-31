// Small motions and gestures for the home page.
// Everything still works with "reduce motion" on: the action happens, only the movement is skipped.
const Motion = (() => {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const ok = () => !reduced.matches && typeof Element.prototype.animate === 'function';

  const SPRING = 'cubic-bezier(0.34, 1.56, 0.64, 1)';
  const OUT = 'cubic-bezier(0.22, 1, 0.36, 1)';
  const HOLD_MS = 800;   // keep in step with .btn-hold.holding in home.css
  const SWIPE_MIN = 96;  // px to the left that removes a row

  // A few dots fly out of an element, once, when something is finished.
  function burst(el) {
    if (!el || !ok() || document.hidden) return;
    const box = el.getBoundingClientRect();
    if (!box.width) return;
    const count = 12;
    for (let i = 0; i < count; i++) {
      const dot = document.createElement('span');
      dot.className = 'particle' + (i % 3 ? '' : ' alt');
      dot.setAttribute('aria-hidden', 'true');
      dot.style.left = box.left + box.width / 2 + 'px';
      dot.style.top = box.top + box.height / 2 + 'px';
      document.body.append(dot);
      const angle = (i / count) * 2 * Math.PI;
      const far = 22 + Math.random() * 20;
      const to = 'translate(' + Math.cos(angle) * far + 'px, ' + Math.sin(angle) * far + 'px) scale(0)';
      dot.animate([{ transform: 'none', opacity: 1 }, { transform: to, opacity: 0.6 }], { duration: 650, easing: OUT })
        .onfinish = () => dot.remove();
    }
  }

  // A short shake: "that did not work".
  function nudge(el) {
    if (!el || !ok()) return;
    el.animate([0, -5, 5, -3, 3, 0].map((x) => ({ transform: 'translateX(' + x + 'px)' })), { duration: 320 });
  }

  // Press and hold to confirm. A click without a pointer (keyboard, assistive tech) confirms at once.
  function hold(btn, onConfirm, onTooShort) {
    let timer = 0;
    const stop = () => {
      const early = timer !== 0;
      clearTimeout(timer);
      timer = 0;
      btn.classList.remove('holding');
      return early;
    };
    btn.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      stop();
      btn.classList.add('holding');
      timer = setTimeout(() => { stop(); onConfirm(); }, HOLD_MS);
    });
    btn.addEventListener('pointerup', () => { if (stop()) onTooShort(); });
    ['pointerleave', 'pointercancel'].forEach((name) => btn.addEventListener(name, stop));
    btn.addEventListener('contextmenu', (e) => { if (timer) e.preventDefault(); });
    btn.addEventListener('click', (e) => { if (e.detail === 0) onConfirm(); });
  }

  // Swipe a row to the left with a finger to remove it. To the right it only stretches, then springs back.
  function swipe(item, row, onRemove) {
    let start = null;
    let x = 0;

    const reset = () => {
      const from = x;
      start = null;
      x = 0;
      row.style.transform = '';
      const done = () => { if (!start) item.classList.remove('swiping', 'armed'); };
      if (from && ok()) {
        row.animate([{ transform: 'translateX(' + from + 'px)' }, { transform: 'none' }], { duration: 350, easing: SPRING }).onfinish = done;
      } else done();
    };

    item.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' || !e.isPrimary) return;
      start = { x: e.clientX, y: e.clientY, id: e.pointerId, moving: false };
    });
    item.addEventListener('pointermove', (e) => {
      if (!start || e.pointerId !== start.id) return;
      const dx = e.clientX - start.x;
      if (!start.moving) {
        if (Math.abs(dx) < 10 || Math.abs(dx) < Math.abs(e.clientY - start.y)) return;
        start.moving = true;
        item.setPointerCapture(e.pointerId);
        item.classList.add('swiping');
      }
      x = dx < 0 ? dx : dx / (1 + dx / 40);
      row.style.transform = 'translateX(' + x + 'px)';
      item.classList.toggle('armed', x <= -SWIPE_MIN);
    });
    item.addEventListener('pointerup', (e) => {
      if (!start || e.pointerId !== start.id) return;
      if (x > -SWIPE_MIN) { reset(); return; }
      start = null;
      if (!ok()) { onRemove(); return; }
      const gone = 'translateX(-100%)';
      row.animate([{ transform: 'translateX(' + x + 'px)' }, { transform: gone }], { duration: 160, easing: 'ease-out' }).onfinish = onRemove;
      row.style.transform = gone;
    });
    item.addEventListener('pointercancel', () => { if (start) reset(); });
  }

  // Call before a list is rebuilt. Call the result after it: rows slide to their new place, new rows fade in.
  function keepPlaces(rows) {
    if (!ok()) return () => {};
    const before = new Map([...rows()].map((r) => [r.dataset.id, r.getBoundingClientRect().top]));
    return () => rows().forEach((r) => {
      const was = before.get(r.dataset.id);
      const by = was === undefined ? 0 : was - r.getBoundingClientRect().top;
      if (was === undefined) r.animate([{ opacity: 0, transform: 'translateY(8px)' }, {}], { duration: 260, easing: OUT });
      else if (Math.abs(by) > 1) r.animate([{ transform: 'translateY(' + by + 'px)' }, {}], { duration: 260, easing: OUT });
    });
  }

  function pop(el) {
    if (ok()) el.animate([{ transform: 'translateY(-14px) scale(0.6)', opacity: 0 }, {}], { duration: 300, easing: SPRING });
  }

  return { burst, nudge, hold, swipe, keepPlaces, pop };
})();
