"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type RefObject } from "react";
import { useTheme } from "../theme-provider";
import { IconButton } from "../ui/icon-button";
import type { PixelSceneDescriptor, PixelSceneRuntime } from "./runtime";

type Loader<Props> = () => Promise<{ default: PixelSceneDescriptor<Props> }>;

/** Keep the loader at module scope. Changes to props or theme do not remount the scene. */
export function usePixelSceneStage<Props = void>(load: Loader<Props>, props: Props) {
  const { theme } = useTheme();
  const root = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const runtime = useRef<PixelSceneRuntime<Props> | null>(null);
  const currentTheme = useRef(theme);
  const currentProps = useRef(props);
  const [paused, setPaused] = useState<boolean>();

  useLayoutEffect(() => {
    currentTheme.current = theme;
    // For changes the context wins. The parent may still be removing .dark.
    runtime.current?.setNight(theme === "dark");
  }, [theme]);

  useLayoutEffect(() => {
    currentProps.current = props;
    runtime.current?.update(props);
  }, [props]);

  useEffect(() => {
    const node = root.current, surface = canvas.current;
    if (!node || !surface || !surface.getContext("2d", { alpha: false })) return;
    let disposed = false;
    void Promise.all([import("./runtime"), load()]).then(([{ createPixelSceneRuntime }, module]) => {
      if (disposed || !node.isConnected) return;
      // A server snapshot can still say light. Sample the pre-paint class and
      // the latest committed context *after* both imports, before any drawing.
      const doc = node.ownerDocument;
      const night = currentTheme.current === "dark" || doc.documentElement.classList.contains("dark");
      runtime.current = createPixelSceneRuntime(module.default, {
        root: node, canvas: surface, header: doc.querySelector<HTMLElement>(".site-header"),
        props: currentProps.current, night, onPauseChange: setPaused,
      });
    });
    return () => {
      disposed = true;
      runtime.current?.destroy();
      runtime.current = null;
    };
  }, [load]);

  return {
    root, canvas, paused: !!paused, ready: paused !== undefined,
    togglePause: () => runtime.current?.setPaused(!paused),
    replay: () => runtime.current?.replay(),
    update: (next: Props) => runtime.current?.update(next),
  };
}

type StageProps = ComponentProps<"canvas"> & {
  stage: {
    canvas: RefObject<HTMLCanvasElement | null>;
    ready: boolean;
    paused: boolean;
    togglePause(): void;
  };
  pauseLabel: string;
  pauseProps?: Pick<ComponentProps<typeof IconButton>, "size" | "className"> & Record<`data-${string}`, string>;
  toolsClassName?: string;
};

export function PixelSceneStage({ stage, pauseLabel, pauseProps, toolsClassName, ...canvasProps }: StageProps) {
  const { canvas, ready, paused, togglePause } = stage;
  const button = <IconButton {...pauseProps} hidden={!ready} label={pauseLabel}
    icon={paused ? "play" : "pause"} onClick={togglePause} />;
  return <>
    <canvas {...canvasProps} ref={canvas} hidden={!ready} />
    {toolsClassName ? <div className={toolsClassName}>{button}</div> : button}
  </>;
}
