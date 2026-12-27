import { memo, useEffect, useRef, useState } from "react";
import { useI18n } from "../_lib/i18n-provider";
import { Characters } from "./login-characters";
import { Meadow } from "./login-meadow";
import { Button } from "./ui/controls";
import styles from "./login-pixel-scene.module.css";

type Mood = "idle" | "peeking" | "shy";

const Artwork = memo(function Artwork() {
  return <svg viewBox="0 0 112 58" className="block h-auto w-full" shapeRendering="crispEdges" focusable="false">
    <Meadow />
    <Characters />
  </svg>;
});

function followPointer(scene: HTMLDivElement) {
  const actors = Array.from(scene.querySelectorAll<SVGGElement>("[data-mob]"), mob => ({
    mob, eyes: mob.querySelector<SVGPathElement>("[data-eyes]")!,
  }));
  let pending = 0;
  let x = 0, y = 0;

  function track() {
    pending = 0;
    // Read all four sockets before changing any transforms. Dampen motion close to the eyes.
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

  window.addEventListener("pointermove", move, { passive: true });
  document.documentElement.addEventListener("pointerleave", reset);
  window.addEventListener("blur", reset);
  return () => {
    window.removeEventListener("pointermove", move);
    document.documentElement.removeEventListener("pointerleave", reset);
    window.removeEventListener("blur", reset);
    reset();
  };
}

export const LoginPixelScene = memo(function LoginPixelScene({ mood }: { mood: Mood }) {
  const { t } = useI18n();
  const frame = useRef<HTMLDivElement>(null);
  const [paused, setPaused] = useState(false);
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
    const fine = matchMedia("(pointer: fine) and (prefers-reduced-motion: no-preference)");
    let stop: (() => void) | undefined;
    function sync() {
      stop?.();
      stop = fine.matches ? followPointer(frame.current!) : undefined;
    }
    sync();
    fine.addEventListener("change", sync);
    return () => {
      fine.removeEventListener("change", sync);
      stop?.();
    };
  }, [active, mood]);

  return <div className="group contents lg:relative lg:mt-4 lg:block lg:w-full">
    <div ref={frame} aria-hidden="true" data-scene-mood={mood} data-active={active}
      className={`${styles.scene} hidden w-full overflow-hidden rounded-xl border border-[var(--line)] lg:flex`}>
      <Artwork />
    </div>
    <Button className={`absolute right-2 bottom-2 text-xs max-lg:hidden motion-reduce:hidden ${paused ? "" : "pointer-fine:opacity-0 group-hover:opacity-100 focus-visible:opacity-100"}`}
      onClick={() => setPaused(value => !value)}>
      {t(paused ? "login.resumeScene" : "login.pauseScene")}
    </Button>
  </div>;
});
