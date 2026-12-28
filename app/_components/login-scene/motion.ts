import type { Pose } from "./actors";
import { createWorld, type Layout } from "./world";

// A point in the main stage's CSS pixels. The renderer never receives a
// control, form, DOM event or any of the text entered into a field.
export type FocusPoint = { x: number; y: number };
export type SceneState = { focus: FocusPoint | null; passwordVisible: boolean; paused: boolean };

const clamp = (x: number, min = -1) => Math.min(1, Math.max(min, x));

const smoothStep = (u: number) => u * u * (3 - 2 * u);

function channel(duration: number, initial = 0, ease = smoothStep) {
  let from = initial,
    to = initial,
    start = 0,
    span = duration;
  return {
    target(value: number, current: number, now: number, remaining = Math.abs(value - current)) {
      if (to === value) return;
      from = current;
      to = value;
      start = now;
      span = Math.max(90, duration * remaining);
    },
    sample(now: number, instant: boolean) {
      if (instant) from = to;
      const u = clamp((now - start) / span, 0);
      if (u >= 1 || from === to) return to;
      return from + (to - from) * ease(u);
    },
  };
}

export function startScene(context: CanvasRenderingContext2D) {
  const { canvas } = context;
  const data = canvas.dataset;
  const paint = createWorld(context);
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const fine = matchMedia("(pointer: fine)");
  const root = document.documentElement;
  const isNight = () => Number(root.classList.contains("dark"));
  let night = isNight();
  let targetNight = night;
  const daylight = channel(760, night);
  const lean = channel(300, 0, (u) => 1 - (1 - u) ** 3);
  const privacy = channel(420);
  const pose: Pose = { gx: 0, gy: 0, lean: 0, privacy: 0, blink: 0, breath: 0 };
  let state: SceneState = { focus: null, passwordVisible: false, paused: false };
  let layout: Layout | undefined;
  let pointer: FocusPoint | null = null;
  let inView = true;
  let frame = 0;
  let last: number | undefined;
  let clock = 0;

  function syncInk() {
    const ink = night === targetNight ? "" : night < 0.5 ? "dark" : "light";
    if (data.ink !== ink) data.ink = ink;
  }

  function draw(delta: number) {
    if (!layout || !inView || document.hidden) return;
    const { s, y, center, header } = layout;
    const still = reduced.matches || state.paused;
    const target = state.focus ?? pointer;
    if (!state.passwordVisible) {
      const dx = target ? clamp((target.x - center) / Math.max(100, s * 635)) : 0;
      const dy = target ? clamp((target.y + header - y - 310 * s) / Math.max(100, s * 495)) : 0;
      const follow = still ? 1 : 1 - Math.exp(-Math.min(60, delta) / 70);
      pose.gx += (dx - pose.gx) * follow;
      pose.gy += (dy - pose.gy) * follow;
    }
    pose.lean = lean.sample(clock, still);
    pose.privacy = privacy.sample(clock, still);
    pose.breath = still ? 0 : Math.sin((clock * Math.PI) / 1700);
    const blink = still ? 0 : clamp(1 - Math.abs((clock % 4100) - 3210) / 85, 0);
    pose.blink = state.passwordVisible || pose.privacy > 0.1 ? 1 : blink;
    night = daylight.sample(clock, still);
    paint(layout, pose, night, clock);

    // Report only the pose actually painted, without scheduling React renders.
    data.night = String(night);
    syncInk();
    data.lean = String(pose.lean);
    data.privacy = String(pose.privacy);
    data.eyesClosed = String(pose.blink === 1);
    data.gazeX = pose.gx.toFixed(3);
    data.gazeY = pose.gy.toFixed(3);
    data.cloudClock = String(Math.round(clock));
  }

  // One pausable timeline for the sky, the lights and every joint. A change
  // of palette, form mode or backing-store size never reinitializes it.
  function tick(now: number) {
    frame = 0;
    if (document.hidden || !inView) return;
    const delta = now - (last ?? now);
    if (last === undefined || delta >= 30) {
      last = now;
      clock += delta;
      draw(delta);
    }
    frame = requestAnimationFrame(tick);
  }

  function sync() {
    const active = inView && !document.hidden && !state.paused && !reduced.matches;
    data.active = String(active);
    if (active) {
      if (!frame) frame = requestAnimationFrame(tick);
    } else {
      cancelAnimationFrame(frame);
      frame = 0;
      last = undefined;
      pointer = null;
    }
    draw(0);
  }

  function move(event: PointerEvent) {
    if (!frame || state.focus || state.passwordVisible || !fine.matches || event.pointerType === "touch") return;
    const rect = canvas.getBoundingClientRect();
    pointer = { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }
  function leave() {
    pointer = null;
  }

  const theme = new MutationObserver(() => {
    targetNight = isNight();
    // A new palette always takes 760 ms. Interrupted joint movements only
    // cover the distance remaining from the last rendered pose.
    daylight.target(targetNight, night, clock, 1);
    syncInk();
    if (!frame) draw(0);
  });
  theme.observe(root, { attributes: true, attributeFilter: ["class"] });
  const visibility = new IntersectionObserver(([entry]) => {
    inView = entry.isIntersecting;
    sync();
  });
  visibility.observe(canvas);
  document.addEventListener("visibilitychange", sync);
  document.addEventListener("pointermove", move, { passive: true });
  document.documentElement.addEventListener("pointerleave", leave);
  window.addEventListener("blur", leave);
  reduced.addEventListener("change", sync);

  return {
    resize(next: Layout) {
      layout = next;
      const { w, h, header, small } = layout;
      const height = h - header;
      const scale = Math.min(devicePixelRatio || 1, 2, Math.sqrt(2_350_000 / (w * height)));
      const widthPx = Math.round(w * scale),
        heightPx = Math.round(height * scale);
      if (canvas.width !== widthPx) canvas.width = widthPx;
      if (canvas.height !== heightPx) canvas.height = heightPx;
      data.layoutMode = small ? "stacked" : "wide";
      sync();
    },
    update(next: SceneState) {
      if (next.focus || next.passwordVisible) pointer = null;
      state = next;
      if (!next.passwordVisible) lean.target(Number(!!next.focus), pose.lean, clock);
      privacy.target(Number(next.passwordVisible), pose.privacy, clock);
      // Called from a layout effect. Close the eyes in the same paint that
      // exposes the text, even between RAF ticks or with motion disabled.
      sync();
    },
    dispose() {
      cancelAnimationFrame(frame);
      theme.disconnect();
      visibility.disconnect();
      document.removeEventListener("visibilitychange", sync);
      document.removeEventListener("pointermove", move);
      document.documentElement.removeEventListener("pointerleave", leave);
      window.removeEventListener("blur", leave);
      reduced.removeEventListener("change", sync);
    },
  };
}
