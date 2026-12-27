import { memo, useEffect, useRef, useState } from "react";
import { useI18n } from "../_lib/i18n-provider";
import { Characters } from "./login-characters";
import { Meadow } from "./login-meadow";
import { IconButton } from "./ui/icon-button";
import styles from "./login-pixel-scene.module.css";

// data-scene-mood follows the form, even when data-active suspends motion.
// Each data-mob owns its own head and pair of sockets. Only idle tracks input.
type Mood = "idle" | "peeking" | "shy";

const Artwork = memo(function Artwork() {
  return <>
    <Meadow />
    <Characters />
  </>;
});

function followPointer(scene: HTMLDivElement) {
  const actors = Array.from(scene.querySelectorAll<HTMLDivElement>("[data-mob]"), mob => ({
    head: mob.querySelector<HTMLDivElement>("[data-head]")!,
    eyes: mob.querySelector<SVGGElement>("[data-eyes]")!,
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
    actors.forEach(({ head }, index) => {
      head.style.setProperty("--dx", offsets[index][0].toFixed(3));
      head.style.setProperty("--dy", offsets[index][1].toFixed(3));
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
    for (const { head } of actors) {
      head.style.removeProperty("--dx");
      head.style.removeProperty("--dy");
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
  const [desktop, setDesktop] = useState(false);
  const [visible, setVisible] = useState(false);
  const active = visible && !paused;

  useEffect(() => {
    const wide = matchMedia("(min-width: 64rem)");
    let inView = false;
    const sync = () => {
      setDesktop(wide.matches);
      setVisible(wide.matches && inView && !document.hidden);
    };
    const observer = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      sync();
    });
    observer.observe(frame.current!);
    wide.addEventListener("change", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      observer.disconnect();
      wide.removeEventListener("change", sync);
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
      className={`${styles.scene} hidden w-full overflow-hidden rounded-xl border border-[var(--line)] lg:block`}>
      {desktop && <Artwork />}
    </div>
    <IconButton icon={paused ? "play" : "pause"} label={t(paused ? "login.resumeScene" : "login.pauseScene")}
      className="absolute right-2 bottom-2 bg-[var(--panel)] max-lg:hidden motion-reduce:hidden pointer-fine:opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
      onClick={() => setPaused(value => !value)} />
  </div>;
});
