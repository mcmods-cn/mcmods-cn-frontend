import { layout, createScene, plan, duration, curve } from './scene.mjs';

const active = new WeakMap();
const layoutKeys = ['cx','title','headline','blurb','headerH','headerY','side','btnH'];
export function mountNotFound(root, { night, onPauseChange }) {
  if (!root?.classList.contains('mcmods-not-found')) throw new TypeError('Expected .mcmods-not-found');
  active.get(root)?.destroy();

  function part(name) {
    const el = root.querySelector('[data-nf="' + name + '"]');
    if (!el) throw new Error('Missing 404 element: ' + name);
    return el;
  }
  const canvas = part('stage'), pause = part('pause'), retry = part('retry');
  const copy = root.querySelector('.mnf-copy');
  const doc = root.ownerDocument, win = doc.defaultView;
  const reduced = win.matchMedia('(prefers-reduced-motion: reduce)');
  let inView = true;
  let scene = createScene((width, height) => Object.assign(doc.createElement('canvas'), { width, height }));
  let phase = Number(night), goal = phase, paused = reduced.matches;
  let time = 0, wind = 0, last = null, frame = null, once = false, blend = null;
  let pose = plan(0), L = null, dead = false;
  const pointer = { x: 0, y: 0 }, aim = { x: 0, y: 0 };
  const cleanups = [];
  function listen(target, event, fn, options) {
    target.addEventListener(event, fn, options);
    cleanups.push(() => target.removeEventListener(event, fn, options));
  }
  function controls() { onPauseChange(paused); }
  function draw() {
    if (!L || dead || doc.hidden || !inView) return;
    const dark = String(phase >= .49);
    if (root.dataset.nfNight !== dark) root.dataset.nfNight = dark;
    scene(canvas, L, pose, phase, wind);
    canvas.dataset.active = String(!paused);
    canvas.dataset.night = String(phase);
    canvas.dataset.time = String(Math.round(time));
    if (!root.hasAttribute('data-nf-ready')) root.setAttribute('data-nf-ready', '');
  }
  function request() {
    if (!dead && inView && L && frame === null && !doc.hidden && (!paused || phase !== goal)) {
      frame = win.requestAnimationFrame(tick);
    }
  }
  function stop() {
    if (frame !== null) win.cancelAnimationFrame(frame);
    frame = last = null;
  }
  function size() {
    if (dead) return;
    const w = root.clientWidth;
    if (!w || !root.clientHeight) { L = null; stop(); return }
    // Measure without the extra portrait min-height before recomputing orientation.
    delete root.dataset.nfTall;
    let area = layout(w, root.clientHeight);
    root.dataset.nfTall = String(area.tall);
    if (root.clientHeight !== area.h) area = layout(w, root.clientHeight);
    const ratio = Math.min(2, win.devicePixelRatio || 1, Math.sqrt(3100000 / (area.w * area.h)));
    const width = Math.round(w * ratio), height = Math.round(area.h * ratio);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    L = area;
    for (const k of layoutKeys) root.style.setProperty('--mnf-' + k, L[k] + 'px');
    const half = copy.offsetWidth / 2;
    L.copy = { left:L.cx-half, right:L.cx+half, top:L.title, bottom:L.title+copy.offsetHeight };
    // Longer translations and resource names can wrap above the seeker.
    if (L.tall) {
      L.scale = Math.max(.1, Math.min(L.scale, (L.feet-L.copy.bottom-12)/515));
      L.axis = L.w/2 + 96*L.scale;
    }
    draw();
    request();
  }
  function tick(now) {
    frame = null;
    if (dead || !L || doc.hidden || !inView) return;
    if (last !== null && now - last < 28) { request(); return }
    const dt = last === null ? 0 : Math.min(90, now - last);
    last = now;
    if (phase !== goal) {
      phase = goal ? Math.min(1, phase + dt / 3500) : Math.max(0, phase - dt / 3500);
    }
    if (!paused) {
      wind += dt;
      const ease = 1 - Math.exp(-dt / 100);
      pointer.x += ease * (aim.x - pointer.x);
      pointer.y += ease * (aim.y - pointer.y);
      if (blend) {
        blend.now += dt;
        const f = curve(blend.now / blend.ms), end = plan(0, pointer);
        for (const k of Object.keys(end)) pose[k] = blend.start[k] * (1 - f) + end[k] * f;
        if (f >= 1) blend = null;
      } else {
        time += dt;
        if (time >= duration) {
          time %= duration;
          if (once) { once = false; paused = true; time = 0; controls() }
        }
        pose = plan(time, pointer);
      }
    }
    draw();
    request();
  }
  function setNight(on, instant = false) {
    if (dead) return;
    goal = Number(Boolean(on));
    if (instant || paused || reduced.matches) phase = goal;

    draw();
    request();
  }
  function setPaused(on) {
    if (dead) return;
    stop();
    paused = Boolean(on);
    once = false;
    if (paused) phase = goal;
    controls();
    draw();
    request();
  }
  function replay() {
    if (dead) return;
    if (paused) once = true;
    paused = false;
    blend = {
      now: 0, start: { ...pose },
      ms: Math.max(150, Math.min(800, Math.abs(pose.tilt - plan(0).tilt) * 4 + 170))
    };
    time = 0;
    last = null;
    controls();
    request();
  }
  function destroy() {
    if (dead) return;
    dead = true;
    stop();
    for (const remove of cleanups) remove();
    cleanups.length = 0;
    active.delete(root);
    scene = L = null;
    delete root.dataset.nfNight;
    delete root.dataset.nfTall;
    delete root.dataset.nfReady;
    for (const k of layoutKeys) root.style.removeProperty('--mnf-' + k);
    canvas.width = canvas.height = 0;
  }

  listen(pause, 'click', () => setPaused(!paused));
  listen(retry, 'click', replay);
  listen(reduced, 'change', () => {
    blend = null;
    if (reduced.matches) { time = 0; pose = plan(0) }
    setPaused(reduced.matches);
  });
  listen(doc, 'visibilitychange', () => {
    stop();
    if (!doc.hidden) { draw(); request() } else canvas.dataset.active = 'false';
  });
  listen(root, 'pointermove', e => {
    if (e.pointerType === 'touch' || paused || !L) return;
    const r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const x = (e.clientX - r.left) * L.w / r.width;
    const y = (e.clientY - r.top) * L.h / r.height;
    aim.x = Math.max(-1, Math.min(1, (x - L.axis) / (L.w * .38)));
    aim.y = Math.max(-1, Math.min(1, (y - L.feet + 398 * L.scale) / (L.h * .42)));
  }, { passive: true });
  listen(root, 'pointerleave', () => { aim.x = aim.y = 0 });
  listen(win, 'resize', size, { passive: true });
  if (win.ResizeObserver) {
    const observer = new win.ResizeObserver(size);
    observer.observe(root);
    observer.observe(copy);
    cleanups.push(() => observer.disconnect());
  }
  if (win.IntersectionObserver) {
    const observer = new win.IntersectionObserver(entries => {
      // Hydration can hide and reveal this canvas within one delivery.
      const entry = entries.at(-1);
      if (dead || inView === entry.isIntersecting) return;
      inView = entry.isIntersecting;
      if (inView) { draw(); request(); } else stop();
      canvas.dataset.active = String(inView && !paused && !doc.hidden);
    });
    observer.observe(canvas);
    cleanups.push(() => observer.disconnect());
  }
  const api = { setNight, replay, setPaused, destroy };
  active.set(root, api);
  try { controls(); size() } catch (err) { destroy(); throw err }
  return api;
}
