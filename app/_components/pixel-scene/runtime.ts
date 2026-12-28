export type PixelFrame = Readonly<{
  /** Continuous scene time, excluding pauses and time out of view. */
  clock: number;
  dt: number;
  now: number;
  phase: number;
  target: number;
  dpr: number;
  paused: boolean;
  reduced: boolean;
  once: boolean;
}>;

export interface PixelSceneHost {
  root: HTMLElement;
  canvas: HTMLCanvasElement;
  frame: PixelFrame;
  signal: AbortSignal;
  observe(element: Element): void;
  makeCanvas(width: number, height: number): HTMLCanvasElement;
  repaint(): void;
}

interface Renderer<Props> {
  /** Apply route-specific DOM geometry and return the canvas height in CSS pixels. */
  layout(width: number, viewportHeight: number): number;
  draw(frame: PixelFrame): void;
  advance?(frame: PixelFrame): void | "loop";
  sync?(): void;
  update?(props: Props): void;
  pointerMove?(event: PointerEvent): void;
  suspend?(): void;
  replay?(): void;
  destroy?(): void;
}

export interface PixelSceneDescriptor<Props = void> {
  transitionMs: number;
  maxPixels?: number;
  nightKey?: string;
  nightThreshold?: number;
  create(host: PixelSceneHost, props: Props): Renderer<Props>;
}

export interface PixelSceneRuntime<Props = void> {
  setPaused(paused: boolean): void;
  setNight(night: boolean, instant?: boolean): void;
  update(props: Props): void;
  resize(): void;
  replay(): void;
  destroy(): void;
}

type Options<Props> = {
  root: HTMLElement;
  canvas: HTMLCanvasElement;
  header: HTMLElement | null;
  night: boolean;
  props: Props;
  onPauseChange(paused: boolean): void;
};

const mounted = new WeakMap<HTMLElement, { destroy(): void }>();

export function createPixelSceneRuntime<Props>(
  descriptor: PixelSceneDescriptor<Props>,
  { root, canvas, header, night, props, onPauseChange }: Options<Props>,
): PixelSceneRuntime<Props> {
  mounted.get(root)?.destroy();
  const doc = root.ownerDocument;
  const win = doc.defaultView!;
  const reduced = win.matchMedia("(prefers-reduced-motion: reduce)");
  const listeners = new win.AbortController();
  const { signal } = listeners;
  const { transitionMs, nightKey = "pixelNight", nightThreshold = .5, maxPixels = 3_000_000 } = descriptor;
  const frame = {
    clock: 0, dt: 0, now: 0, dpr: 1, phase: Number(night), target: Number(night),
    paused: reduced.matches, reduced: reduced.matches, once: false,
  };
  let renderer: Renderer<Props> | undefined;
  let inView = true, sized = false, manuallyPaused = false;
  let raf: number | null = null, last: number | null = null;
  const awake = () => !signal.aborted && sized && inView && !doc.hidden;

  function paintTheme() {
    const dark = String(frame.phase >= nightThreshold);
    if (root.dataset[nightKey] !== dark) root.dataset[nightKey] = dark;
  }

  function repaint() {
    if (!awake()) return;
    paintTheme();
    renderer!.draw(frame);
    canvas.dataset.night = String(frame.phase);
    canvas.dataset.active = String(!frame.paused);
  }

  function request() {
    if (raf === null && awake() && !frame.paused) raf = win.requestAnimationFrame(tick);
  }

  function stop() {
    if (raf !== null) win.cancelAnimationFrame(raf);
    raf = last = null;
    canvas.dataset.active = "false";
  }

  function tick(now: number) {
    raf = null;
    if (!awake() || frame.paused) return;
    // Cap redraws around 30 fps. Never advance by the time spent in a hidden tab.
    if (last !== null && now - last < 29) { request(); return; }
    frame.now = now;
    frame.dt = last === null ? 0 : Math.min(95, now - last);
    last = now;
    frame.clock += frame.dt;
    if (frame.phase !== frame.target) {
      const step = frame.dt / transitionMs;
      frame.phase = frame.target ? Math.min(1, frame.phase + step) : Math.max(0, frame.phase - step);
    }
    if (renderer!.advance?.(frame) === "loop" && frame.once) {
      // A one-shot replay under reduced motion is not a manual pause.
      changePlayback(true);
      return;
    }
    repaint();
    request();
  }

  function setNight(on: boolean, instant = false) {
    if (signal.aborted) return;
    frame.target = Number(on);
    if (instant || frame.paused || frame.reduced) {
      frame.phase = frame.target;
      paintTheme();
      repaint();
    }
    request();
  }

  function refresh() {
    if (!awake()) return;
    renderer!.sync?.();
    repaint();
    request();
  }

  function visibility() {
    if (signal.aborted) return;
    stop();
    if (awake()) refresh();
    else renderer!.suspend?.();
  }

  function setPaused(paused: boolean) {
    if (signal.aborted) return;
    manuallyPaused = paused;
    changePlayback(paused);
  }

  function changePlayback(paused: boolean) {
    stop();
    frame.once = false;
    frame.paused = paused;
    if (paused) frame.phase = frame.target;
    onPauseChange(paused);
    refresh();
  }

  function replay() {
    if (signal.aborted || !renderer?.replay) return;
    stop();
    frame.once ||= frame.paused;
    frame.paused = false;
    renderer.replay();
    onPauseChange(false);
    repaint();
    request();
  }

  function resize() {
    if (signal.aborted) return;
    const width = root.clientWidth;
    const viewportHeight = Math.max(1, win.innerHeight - (header?.offsetHeight ?? 0));
    const height = width && renderer!.layout(width, viewportHeight);
    sized = width > 0 && height > 0;
    if (!sized) { stop(); return; }
    frame.dpr = Math.min(2, win.devicePixelRatio || 1, Math.sqrt(maxPixels / (width * height)));
    const w = Math.max(1, Math.round(width * frame.dpr));
    const h = Math.max(1, Math.round(height * frame.dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    refresh();
  }

  const sizes = new win.ResizeObserver(resize);
  const intersections = new win.IntersectionObserver(entries => {
    // A hide and a reveal can arrive together during hydration.
    const entry = entries.at(-1);
    if (!entry || signal.aborted || entry.isIntersecting === inView) return;
    inView = entry.isIntersecting;
    visibility();
  });

  function destroy() {
    if (signal.aborted) return;
    listeners.abort();
    stop();
    sizes.disconnect();
    intersections.disconnect();
    try {
      renderer?.destroy?.();
    } finally {
      renderer = undefined;
      delete root.dataset[nightKey];
      delete canvas.dataset.night;
      canvas.width = canvas.height = 0;
      mounted.delete(root);
    }
  }

  const api = { setNight, setPaused, resize, replay, destroy, update: (next: Props) => renderer?.update?.(next) };
  mounted.set(root, api);
  try {
    renderer = descriptor.create({
      root, canvas, frame, signal, repaint,
      observe: element => sizes.observe(element),
      makeCanvas: (width, height) => Object.assign(doc.createElement("canvas"), { width, height }),
    }, props);
    sizes.observe(root);
    if (header) sizes.observe(header);
    intersections.observe(canvas);
    win.addEventListener("resize", resize, { passive: true, signal });
    doc.addEventListener("visibilitychange", visibility, { signal });
    root.addEventListener("pointermove", event => renderer?.pointerMove?.(event), { passive: true, signal });
    reduced.addEventListener("change", event => {
      frame.reduced = event.matches;
      changePlayback(frame.reduced || manuallyPaused);
    }, { signal });
    setNight(night, true);
    resize();
    onPauseChange(frame.paused);
    return api;
  } catch (error) {
    destroy();
    throw error;
  }
}
