import { sceneLayout, createWorld } from './scene.mjs';
import { createChatPicker, chatLength, chatEase } from './conversation.mjs';

const instances = new WeakMap();
const clamp = (x, lo = -1, hi = 1) => Math.min(hi, Math.max(lo, x));

// Mount once per route. Keep the form panel and the canvas stable across tab changes.
// Visibility is the only password state accepted by this module.
export function mountLogin(root, options) {
  const canvas = root?.querySelector('canvas[data-mc-scene]');
  const panel = root?.querySelector('[data-mc-panel]');
  const hero = root?.querySelector('[data-mc-hero]');
  if (!canvas || !panel) throw new Error('Missing [data-mc-scene] or [data-mc-panel]');
  instances.get(root)?.destroy();
  const doc = root.ownerDocument, win = doc.defaultView;
  const media = win.matchMedia('(prefers-reduced-motion: reduce)');
  const unsubscribe = [];
  const now = () => win.performance.now();
  function listen(target, event, fn, flags) {
    target.addEventListener(event, fn, flags);
    unsubscribe.push(() => target.removeEventListener(event, fn, flags));
  }
  let store = null;
  try { store = win.localStorage; } catch { /* In-memory rotation still works. */ }
  const pick = createChatPicker(store);
  let draw = createWorld((width, height) =>
    Object.assign(doc.createElement('canvas'), { width, height }));
  let done = false, raf = 0, last = null, clock = 0, L, quality = 1;
  let phase = Number(options.night), target = phase;
  let paused = !!options.paused, inView = true;
  // Snapshot changes in the listener so a pending RAF cannot consume a
  // media query change before it resets the pose and the sky together.
  let reduced = media.matches;
  const still = () => paused || reduced;
  const awake = () => !done && !doc.hidden && inView && !!L;
  let autoVisible = false, explicit = options.passwordVisible === true;
  let active = null, ax = 0, ay = 0, chat = null, quiet = 4300;
  const pose = { gx:0, gy:0, lean:0, privacy:0, blink:0, breath:0, time:0, chat:null };
  const track = { lean:{to:0, start:0, from:0, length:1}, privacy:{to:0, start:0, from:0, length:1} };
  const visible = () => explicit || autoVisible;
  function request() {
    if (!raf && awake() && !still()) raf = win.requestAnimationFrame(tick);
  }
  function stopChat() {
    chat = pose.chat = null;
    quiet = clock + 4300;
  }
  function interrupt() {
    quiet = clock + 4300;
    if (chat && chat.stop == null) chat.stop = clock;
  }
  function conversation() {
    if (active || visible() || pose.privacy > .001 || pose.lean > .01 ||
        phase !== target || still()) { stopChat(); return null; }
    if (!chat && clock >= quiet) {
      const pair = pick(phase);
      chat = { pair, lines:options.dialogue(pair)?.split(' / '), start:clock, stop:null };
    }
    if (!chat) return null;
    const elapsed = clock - chat.start;
    const strength = chat.stop == null ? 1 : 1 - chatEase(0, 165, clock - chat.stop);
    if (elapsed >= chatLength || strength < .001) {
      if (chat.stop == null) quiet = clock + 8000 + Math.random() * 6000;
      chat = null;
      return null;
    }
    return { pair:chat.pair, lines:chat.lines, elapsed, strength };
  }
  function aim(x,y) {
    if (!L || visible()) return;
    const r = canvas.getBoundingClientRect();
    ax = clamp((x - r.left - L.center) / Math.max(100, L.s*585));
    ay = clamp((y - r.top - (L.y + L.s*310)) / Math.max(100, L.s*440));
    request();
  }
  function ramp(key, on) {
    const a = track[key], next = Number(on);
    if (a.to === next) return;
    a.from = pose[key]; a.start = now(); a.to = next;
    a.length = Math.max(90, (key === 'lean' ? 300 : 420) * Math.abs(next-a.from));
  }
  function sample(key,t) {
    const a = track[key];
    const k = still() ? 1 : clamp((t-a.start)/a.length,0,1);
    const v = key === 'lean' ? 1-(1-k)**3 : k*k*(3-2*k);
    return a.from+(a.to-a.from)*v;
  }
  function hasPlaintext() {
    return Array.from(panel.querySelectorAll('input[data-mc-secret]')).some(el =>
      el.type === 'text' && !el.closest('[hidden]') && el.getClientRects().length > 0);
  }
  function sync() {
    if (done) return;
    const focus = root.getRootNode().activeElement || doc.activeElement;
    const field = focus?.closest('input,textarea,select,[data-mc-field],[data-mc-reveal]');
    active = field && panel.contains(field) ? field : null;
    const wasVisible = autoVisible;
    autoVisible = hasPlaintext();
    if (active) {
      const r = active.getBoundingClientRect();
      aim(r.left+r.width*.55,r.top+r.height/2);
    }
    if (!active && !visible()) ax = ay = 0;
    if (wasVisible !== autoVisible) stopChat();
    ramp('lean', !!active);
    ramp('privacy', visible());
    if (active || visible()) stopChat();
    if (still()) {
      track.lean.start = track.privacy.start = -Infinity;
      pose.lean = Number(!!active);
      pose.privacy = Number(visible());
      pose.blink = pose.privacy;
      pose.gx = pose.gy = 0;
      paint();
    } else {
      if (visible() && canvas.dataset.sceneMood !== 'shy') {
        pose.blink = 1;
        paint();
      }
      request();
    }
  }
  function setPasswordVisible(on) {
    if (done) return;
    explicit = on === true;
    sync();
  }
  function paintTheme() {
    const dim = String(phase >= .47);
    if (root.dataset.mcNight !== dim) root.dataset.mcNight = dim;
  }
  function setPaused(on) {
    if (done || paused === on) return;
    paused = on;
    restart();
  }
  function setNight(on, instant = false) {
    if (done) return;
    target = Number(!!on);
    if (instant || still()) phase = target;
    stopChat(); paintTheme();
    if (still()) paint(); else request();
  }
  function resize() {
    if (done) return;
    const w = root.clientWidth;
    if (!w) { L = null; suspend(); return; }
    const H = Math.max(1,options.viewportHeight?.() || win.innerHeight);
    let a = sceneLayout(w,H);
    if (!a.small) a = sceneLayout(w,Math.max(620,H));
    root.dataset.mcSmall = String(a.small);
    canvas.dataset.layoutMode = a.small ? 'stacked' : 'wide';
    for (const k of ['copyX','copyY','cardX','cardY','cardW','u'])
      root.style.setProperty('--mcl-'+k, a[k]+'px');
    const height = Math.max(a.h, H, a.cardY + panel.offsetHeight + 20);
    root.style.setProperty('--mcl-height', Math.ceil(height)+'px');
    a.h = root.clientHeight || Math.ceil(height);
    if (hero) {
      const half = hero.offsetWidth / 2;
      a.copy = { left:a.copyX-half, right:a.copyX+half, top:a.copyY, bottom:a.copyY+hero.offsetHeight };
    }
    L = a;
    const dpr = Math.min(win.devicePixelRatio || 1,2,Math.sqrt(2350000/(w*L.h)));
    const rw = Math.max(1,Math.round(w*dpr)), rh = Math.max(1,Math.round(L.h*dpr));
    if (canvas.width !== rw || canvas.height !== rh) {
      canvas.width = rw; canvas.height = rh;
    }
    quality = clamp(L.s*dpr*1.15,.55,1.12);
    sync();
    if (!still()) paint();
  }
  function paint() {
    if (!awake()) return;
    draw(canvas,L,pose,phase,clock,quality);
    const d = canvas.dataset;
    d.active = String(!still());
    d.sceneMood = visible() ? 'shy' : active ? 'peeking' : chat ? 'chat' : 'idle';
    d.eyesClosed = String(pose.blink === 1);
    d.gazeX = String(pose.gx); d.gazeY = String(pose.gy);
    d.lean = String(pose.lean); d.privacy = String(pose.privacy);
    d.cloudClock = String(Math.round(clock)); d.night = String(phase);
  }
  function suspend() {
    win.cancelAnimationFrame(raf); raf = 0; last = null;
    canvas.dataset.active = 'false';
    stopChat();
  }
  function restart() {
    suspend();
    if (still()) { phase = target; paintTheme(); }
    sync();
  }
  function tick(t) {
    raf = 0;
    if (!awake() || still()) return;
    if (last != null && t-last < 29) { request(); return; }
    const dt = last == null ? 0 : clamp(t-last,0,95);
    last = t;
    clock += dt;
    if (phase !== target) {
      phase = target ? Math.min(1,phase+dt/4500) : Math.max(0,phase-dt/4500);
      paintTheme();
    }
    const smooth = visible() ? 0 : 1-Math.exp(-dt/70);
    pose.gx += (ax-pose.gx)*smooth; pose.gy += (ay-pose.gy)*smooth;
    pose.lean = sample('lean',t); pose.privacy = sample('privacy',t);
    pose.time = clock;
    pose.breath = Math.sin(pose.time*Math.PI/1700);
    pose.blink = visible() || pose.privacy > .1 ? 1 : clamp(1-Math.abs(pose.time%4100-3210)/85,0,1);
    pose.chat = conversation();
    paint(); request();
  }
  function destroy() {
    if (done) return;
    done = true;
    win.cancelAnimationFrame(raf);
    for (const off of unsubscribe) off();
    unsubscribe.length = 0;
    changes.disconnect(); sizes?.disconnect(); observer?.disconnect();
    draw = L = active = null;
    canvas.width = canvas.height = 0;
    instances.delete(root);
    for (const k of ['copyX','copyY','cardX','cardY','cardW','u','height'])
      root.style.removeProperty('--mcl-'+k);
    delete root.dataset.mcSmall; delete root.dataset.mcNight;
  }
  const api = { setPaused, setNight, setPasswordVisible, sync, resize, destroy };
  instances.set(root,api);
  const changes = new win.MutationObserver(sync);
  changes.observe(panel,{subtree:true,childList:true,attributes:true,
    attributeFilter:['type','hidden','data-mc-secret','style','class']});
  const sizes = win.ResizeObserver ? new win.ResizeObserver(resize) : null;
  sizes?.observe(root); sizes?.observe(panel); if (hero) sizes?.observe(hero);
  const observer = win.IntersectionObserver ? new win.IntersectionObserver(entries => {
    // This observer tracks one canvas. Use its latest visibility in a batch.
    const entry = entries.at(-1);
    if (done || inView === entry.isIntersecting) return;
    inView = entry.isIntersecting;
    if (inView) sync(); else suspend();
  }) : null;
  observer?.observe(canvas);
  listen(panel,'focusin',sync);
  listen(panel,'focusout',()=>queueMicrotask(sync));
  listen(root,'pointermove',e=>{
    interrupt();
    if (!active && e.pointerType !== 'touch' && !still()) aim(e.clientX,e.clientY);
  },{passive:true});
  listen(root,'pointerleave',()=>{ if (!still() && !visible()) { if (active) sync(); else { ax = ay = 0; request(); } } });
  for (const type of ['pointerdown','focusin','keydown','input','wheel'])
    listen(root,type,interrupt,{passive:true,capture:true});
  listen(win,'resize',resize,{passive:true});
  listen(media,'change',event => { reduced = event.matches; restart(); });
  listen(doc,'visibilitychange',() => {
    if (doc.hidden) suspend(); else sync();
  });
  try { paintTheme(); resize(); } catch (err) { destroy(); throw err; }
  return api;
}
