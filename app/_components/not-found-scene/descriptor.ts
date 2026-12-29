import type { PixelSceneDescriptor } from "../pixel-scene/runtime";
import { createScene, layout } from "./scene.mjs";
import { curve, duration, plan } from "./motion.mjs";

const layoutKeys = ["cx", "title", "headline", "blurb", "headerH", "headerY", "side", "btnH"] as const;
type Layout = ReturnType<typeof layout> & { copy?: { left: number; right: number; top: number; bottom: number } };
type Pose = ReturnType<typeof plan>;

const notFound: PixelSceneDescriptor = {
  transitionMs: 3500, maxPixels: 3_100_000, nightKey: "nfNight", nightThreshold: .49,
  create({ root, canvas, frame, observe, makeCanvas, signal }) {
    const copy = root.querySelector<HTMLElement>(".mnf-copy");
    if (!copy) throw new Error("Missing 404 element: .mnf-copy");
    observe(copy);
    const draw = createScene(makeCanvas);
    const pointer = { x: 0, y: 0 }, aim = { x: 0, y: 0 };
    let area: Layout, time = 0, pose = plan(0);
    let blend: { elapsed: number; ms: number; start: Pose } | undefined;
    root.addEventListener("pointerleave", () => { aim.x = aim.y = 0; }, { signal });

    return {
      layout(width) {
        // Remove the portrait minimum before recomputing orientation.
        delete root.dataset.nfTall;
        area = layout(width, root.clientHeight);
        root.dataset.nfTall = String(area.tall);
        if (root.clientHeight !== area.h) area = layout(width, root.clientHeight);
        for (const key of layoutKeys) root.style.setProperty("--mnf-" + key, area[key] + "px");
        const half = copy.offsetWidth / 2;
        area.copy = { left: area.cx - half, right: area.cx + half,
          top: area.title, bottom: area.title + copy.offsetHeight };
        if (area.tall) {
          area.scale = Math.max(.1, Math.min(area.scale, (area.feet - area.copy.bottom - 12) / 515));
          area.axis = area.w / 2 + 96 * area.scale;
        }
        return area.h;
      },
      sync() {
        if (frame.reduced && frame.paused) {
          blend = undefined;
          time = 0;
          pose = plan(0);
        }
      },
      pointerMove(event) {
        if (event.pointerType === "touch" || frame.paused || !area) return;
        const r = canvas.getBoundingClientRect();
        if (!r.width || !r.height) return;
        const x = (event.clientX - r.left) * area.w / r.width;
        const y = (event.clientY - r.top) * area.h / r.height;
        aim.x = Math.max(-1, Math.min(1, (x - area.axis) / (area.w * .38)));
        aim.y = Math.max(-1, Math.min(1, (y - area.feet + 398 * area.scale) / (area.h * .42)));
      },
      replay() {
        blend = { elapsed: 0, start: { ...pose },
          ms: Math.max(150, Math.min(800, Math.abs(pose.tilt - plan(0).tilt) * 4 + 170)) };
        time = 0;
      },
      advance({ dt, once }) {
        const ease = 1 - Math.exp(-dt / 100);
        pointer.x += ease * (aim.x - pointer.x);
        pointer.y += ease * (aim.y - pointer.y);
        if (blend) {
          blend.elapsed += dt;
          const f = curve(blend.elapsed / blend.ms), end = plan(0, pointer);
          for (const key of Object.keys(end) as (keyof Pose)[]) {
            pose[key] = blend.start[key] * (1 - f) + end[key] * f;
          }
          if (f >= 1) blend = undefined;
          return;
        }
        time += dt;
        const loop = time >= duration;
        if (loop) time = once ? 0 : time % duration;
        pose = plan(time, pointer);
        if (loop) return "loop";
      },
      draw({ phase, clock }) {
        draw(canvas, area, pose, phase, clock);
        canvas.dataset.time = String(Math.round(time));
        if (!root.hasAttribute("data-nf-ready")) root.dataset.nfReady = "";
      },
      destroy() {
        delete root.dataset.nfTall;
        delete root.dataset.nfReady;
        for (const key of layoutKeys) root.style.removeProperty("--mnf-" + key);
      },
    };
  },
};

export default notFound;
