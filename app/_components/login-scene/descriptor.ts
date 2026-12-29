import type { PixelSceneDescriptor } from "../pixel-scene/runtime";
import { chatEase, chatLength, createChatPicker } from "./conversation.mjs";
import { createWorld, sceneLayout } from "./scene.mjs";

interface LoginOptions {
  passwordVisible: boolean;
  dialogue(id: number): string | undefined;
}

type Chat = { pair: number; lines?: string[]; start: number; stop?: number };
type Layout = ReturnType<typeof sceneLayout> & {
  copy?: { left: number; right: number; top: number; bottom: number };
};
const layoutKeys = ["copyX", "copyY", "cardX", "cardY", "cardW", "u"] as const;
const clamp = (value: number, min = -1, max = 1) => Math.min(max, Math.max(min, value));

const login: PixelSceneDescriptor<LoginOptions> = {
  transitionMs: 4500, maxPixels: 2_350_000, nightKey: "mcNight", nightThreshold: .47,
  create({ root, canvas, makeCanvas, frame, observe, signal, repaint }, options) {
    const panel = root.querySelector<HTMLElement>("[data-mc-panel]")!;
    const hero = root.querySelector<HTMLElement>("[data-mc-hero]")!;
    observe(panel);
    observe(hero);
    const doc = root.ownerDocument;
    const win = doc.defaultView!;
    let store = null;
    try { store = win.localStorage; } catch { /* In-memory rotation still works. */ }
    const pick = createChatPicker(store);
    const draw = createWorld(makeCanvas);
    let area: Layout;
    let active: Element | null = null, ax = 0, ay = 0;
    let autoVisible = false;
    const visible = () => options.passwordVisible || autoVisible;
    let chat: Chat | null = null, quiet = 4300;
    const pose = {
      gx: 0, gy: 0, down: false, lean: 0, privacy: 0, blink: 0, breath: 0, time: 0,
      chat: null as ReturnType<typeof conversation>,
    };
    const track = {
      lean: { to: 0, start: 0, from: 0, length: 1 },
      privacy: { to: 0, start: 0, from: 0, length: 1 },
    };

    function stopChat() {
      chat = pose.chat = null;
      quiet = frame.clock + 4300;
    }

    function interrupt() {
      quiet = frame.clock + 4300;
      if (chat && chat.stop == null) chat.stop = frame.clock;
    }

    function conversation() {
      const { clock, phase, target } = frame;
      if (active || visible() || pose.privacy > .001 || pose.lean > .01 || phase !== target) {
        stopChat();
        return null;
      }
      if (!chat && clock >= quiet) {
        const pair = pick(phase);
        chat = { pair, lines: options.dialogue(pair)?.split(" / "), start: clock };
      }
      if (!chat) return null;
      const elapsed = clock - chat.start;
      const strength = chat.stop == null ? 1 : 1 - chatEase(0, 165, clock - chat.stop);
      if (elapsed >= chatLength || strength < .001) {
        if (chat.stop == null) quiet = clock + 8000 + Math.random() * 6000;
        chat = null;
        return null;
      }
      return { pair: chat.pair, lines: chat.lines, elapsed, strength };
    }

    function aim(x: number, y: number) {
      if (!area || visible()) return;
      const r = root.getBoundingClientRect();
      const below = y - r.top - (area.y + area.s * 310);
      if (pose.down) {
        // Even an off-centre control is below all four heads in stacked layout.
        ax = 0;
        ay = clamp(below / (area.s * 1450), .78, 1);
      } else {
        ax = clamp((x - r.left - area.center) / Math.max(100, area.s * 585));
        ay = clamp(below / Math.max(100, area.s * 440));
      }
    }

    function ramp(key: keyof typeof track, on: boolean, instant: boolean) {
      const a = track[key], next = Number(on);
      if (instant) {
        pose[key] = a.from = a.to = next;
      } else if (a.to !== next) {
        a.from = pose[key];
        a.start = win.performance.now();
        a.to = next;
        a.length = Math.max(90, (key === "lean" ? 300 : 420) * Math.abs(next - a.from));
      }
    }

    function sample(key: keyof typeof track) {
      const a = track[key];
      const k = clamp((frame.now - a.start) / a.length, 0, 1);
      const v = key === "lean" ? 1 - (1 - k) ** 3 : k * k * (3 - 2 * k);
      return a.from + (a.to - a.from) * v;
    }

    function sync() {
      if (signal.aborted || !area) return;
      const focus = doc.activeElement;
      const fields = "input, textarea, select, [data-mc-field], [data-mc-reveal]";
      const field = focus?.closest(area.small ? fields + ", button, a[href], [role=combobox]" : fields);
      active = field && panel.contains(field) ? field : null;
      // Registration pickers move focus into a portal outside the panel.
      if (area.small && !active) active = panel.querySelector('[aria-haspopup="dialog"][aria-expanded="true"]');
      const wasVisible = autoVisible;
      autoVisible = [...panel.querySelectorAll<HTMLInputElement>("input[data-mc-secret]")].some(el =>
        el.type === "text" && !el.closest("[hidden]") && el.getClientRects().length > 0);
      if (wasVisible !== autoVisible || active || visible() || frame.paused) stopChat();

      // Drop any previous desktop lean immediately when crossing the breakpoint.
      pose.down = area.small && !!active;
      ramp("lean", !!active && !area.small, area.small || frame.paused);
      ramp("privacy", visible(), frame.paused);
      if (active) {
        const r = active.getBoundingClientRect();
        aim(r.left + r.width * .55, r.top + r.height / 2);
      } else if (!visible()) {
        ax = ay = 0;
      }
      if (pose.down && !visible()) pose.gx = 0;
      if (frame.paused) {
        pose.blink = pose.privacy;
        pose.gx = 0;
        pose.gy = pose.down && !visible() ? ay : 0;
      } else if (visible()) {
        pose.blink = 1;
      }
    }

    function interaction() {
      if (signal.aborted) return;
      sync();
      // Close the eyes synchronously before React exposes any secret.
      if (frame.paused || (visible() && canvas.dataset.sceneMood !== "shy")) repaint();
    }

    const changes = new win.MutationObserver(interaction);
    changes.observe(panel, { subtree: true, childList: true, attributes: true,
      attributeFilter: ["type", "hidden", "aria-expanded", "data-mc-secret", "style", "class"] });
    panel.addEventListener("focusin", interaction, { signal });
    panel.addEventListener("focusout", () => queueMicrotask(interaction), { signal });
    root.addEventListener("pointerleave", () => {
      if (!frame.paused && !visible() && !active) ax = ay = 0;
    }, { signal });
    for (const type of ["pointerdown", "focusin", "keydown", "input", "wheel"]) {
      root.addEventListener(type, interrupt, { passive: true, capture: true, signal });
    }

    return {
      sync,
      suspend: stopChat,
      update(next) {
        options = next;
        interaction();
      },
      pointerMove(event) {
        interrupt();
        if (!active && event.pointerType !== "touch" && !frame.paused) aim(event.clientX, event.clientY);
      },
      layout(width, viewportHeight) {
        area = sceneLayout(width, viewportHeight);
        if (!area.small) area = sceneLayout(width, Math.max(620, viewportHeight));
        root.dataset.mcSmall = String(area.small);
        canvas.dataset.layoutMode = area.small ? "stacked" : "wide";
        for (const key of layoutKeys) root.style.setProperty("--mcl-" + key, area[key] + "px");
        const height = Math.max(area.h, viewportHeight, area.cardY + panel.offsetHeight + 20);
        root.style.setProperty("--mcl-height", Math.ceil(height) + "px");
        area.h = root.clientHeight || Math.ceil(height);
        const half = hero.offsetWidth / 2;
        area.copy = { left: area.copyX - half, right: area.copyX + half,
          top: area.copyY, bottom: area.copyY + hero.offsetHeight };
        return area.h;
      },
      advance({ dt, clock }) {
        const smooth = visible() ? 0 : 1 - Math.exp(-dt / 70);
        pose.gx += (ax - pose.gx) * smooth;
        pose.gy += (ay - pose.gy) * smooth;
        pose.lean = sample("lean");
        pose.privacy = sample("privacy");
        pose.time = clock;
        pose.breath = Math.sin(clock * Math.PI / 1700);
        pose.blink = visible() || pose.privacy > .1 ? 1 : clamp(1 - Math.abs(clock % 4100 - 3210) / 85, 0, 1);
        pose.chat = conversation();
      },
      draw({ phase, clock, dpr }) {
        draw(canvas, area, pose, phase, clock, clamp(area.s * dpr * 1.15, .55, 1.12));
        const d = canvas.dataset;
        d.sceneMood = visible() ? "shy" : active ? "peeking" : chat ? "chat" : "idle";
        d.eyesClosed = String(pose.blink === 1);
        d.gazeX = String(pose.gx);
        d.gazeY = String(pose.gy);
        d.lean = String(pose.lean);
        d.privacy = String(pose.privacy);
        d.cloudClock = String(Math.round(clock));
      },
      destroy() {
        changes.disconnect();
        for (const key of [...layoutKeys, "height"]) root.style.removeProperty("--mcl-" + key);
        delete root.dataset.mcSmall;
      },
    };
  },
};

export default login;
