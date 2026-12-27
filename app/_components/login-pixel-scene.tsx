import { memo, useEffect, useRef, useState } from "react";
import { Characters } from "./login-characters";
import { Meadow } from "./login-meadow";
import styles from "./login-pixel-scene.module.css";

type Mood = "idle" | "peeking" | "shy";

const Artwork = memo(function Artwork() {
  return <svg viewBox="0 0 218 112" className="block h-auto w-full" shapeRendering="crispEdges" focusable="false">
    <Meadow />
    <Characters />
  </svg>;
});

export const LoginPixelScene = memo(function LoginPixelScene({ mood, paused }: { mood: Mood; paused: boolean }) {
  const frame = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const active = visible && !paused;

  useEffect(() => {
    let inView = false;
    const sync = () => setVisible(inView && !document.hidden);
    const observer = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      sync();
    });
    observer.observe(frame.current!);
    document.addEventListener("visibilitychange", sync);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", sync);
    };
  }, []);

  useEffect(() => {
    if (!active || mood !== "idle") return;
    const scene = frame.current!;
    const fine = matchMedia("(pointer: fine) and (prefers-reduced-motion: no-preference)");
    const actors = Array.from(scene.querySelectorAll<SVGGElement>("[data-mob]"), mob => ({
      mob, eyes: mob.querySelector<SVGPathElement>("[data-eyes]")!,
    }));
    let pending = 0;
    let x = 0, y = 0;

    function track() {
      pending = 0;
      // Read every socket before writing. The pupils move inside these bounds.
      const offsets = actors.map(({ eyes }) => {
        const rect = eyes.getBoundingClientRect();
        const dx = x - (rect.left + rect.width / 2);
        const dy = y - (rect.top + rect.height / 2);
        const distance = Math.max(rect.width, Math.hypot(dx, dy), 1);
        return [dx / distance, dy / distance];
      });
      actors.forEach(({ mob }, index) => {
        mob.style.setProperty("--dx", offsets[index][0].toFixed(3));
        mob.style.setProperty("--dy", offsets[index][1].toFixed(3));
      });
    }

    function move(event: PointerEvent) {
      if (event.pointerType === "touch") return;
      x = event.clientX;
      y = event.clientY;
      if (!pending) pending = requestAnimationFrame(track);
    }

    function reset() {
      cancelAnimationFrame(pending);
      pending = 0;
      for (const { mob } of actors) {
        mob.style.removeProperty("--dx");
        mob.style.removeProperty("--dy");
      }
    }

    function stop() {
      window.removeEventListener("pointermove", move);
      document.documentElement.removeEventListener("pointerleave", reset);
      reset();
    }

    function sync() {
      if (fine.matches) {
        window.addEventListener("pointermove", move, { passive: true });
        document.documentElement.addEventListener("pointerleave", reset);
      } else stop();
    }

    sync();
    fine.addEventListener("change", sync);
    return () => {
      fine.removeEventListener("change", sync);
      stop();
    };
  }, [active, mood]);

  return <div ref={frame} aria-hidden="true" data-scene-mood={mood} data-active={active}
    className={`${styles.scene} mt-4 hidden w-full overflow-hidden rounded-2xl border border-[var(--line)] lg:flex`}>
    <Artwork />
  </div>;
});
