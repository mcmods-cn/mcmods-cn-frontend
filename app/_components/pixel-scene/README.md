# Pixel scenes

A scene is one lazy client module exporting a `PixelSceneDescriptor`. Keep the loader at module scope in the route. Each route imports only its own layout, sprites, dialogue and choreography. See the [login](../login-scene/descriptor.ts) and [404](../not-found-scene/descriptor.ts) descriptors.

- [stage.tsx](./stage.tsx) connects the root, canvas and localized pause button to React. It reads the current theme after imports resolve, passes changing props to `update` and releases the runtime on unmount. Give the root a theme-aware CSS fallback for the time before hydration.
- [runtime.ts](./runtime.ts) observes the root, site header and canvas visibility, caps the backing store at 2× and the scene pixel budget, and owns the animation loop. `clock` and `dt` are milliseconds. `phase` starts at the resolved theme and travels toward `target` (0 day, 1 night) over `transitionMs`. Pausing or requesting reduced motion snaps the sky to its target.
- [sky-primitives.ts](./sky-primitives.ts) provides `createSky` for the palette, arcs, clouds and stars. Pass the orbit returned by `paintSky` to `paintReflection` after drawing the lake.
- [terrain-primitives.ts](./terrain-primitives.ts) provides a seeded brush for blocks, plants, trees, cottages and lanterns. Cache day and night layers with identical seeds. Use `drawSubsoil` for underground tiles to keep the grass fringe at the surface.

## Add a scene

For example, save this descriptor in `maintenance/descriptor.ts` beside the library. The runtime sizes the canvas before calling `draw`. Keep route-specific geometry in `layout`, which returns a CSS height.

```ts
import type { PixelSceneDescriptor } from "../pixel-scene/runtime";

export default {
  transitionMs: 3500,
  create({ canvas }) {
    const ctx = canvas.getContext("2d")!;
    return {
      layout: (_width, viewportHeight) => viewportHeight,
      draw({ phase, clock }) {
        const light = 80 - 66 * phase;
        ctx.fillStyle = `hsl(218 65% ${light}%)`;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = "#fff";
        ctx.fillRect(Math.floor(clock / 20) % canvas.width, 32, 8, 8);
      },
    };
  },
} satisfies PixelSceneDescriptor;
```

Load it from a client component inside the theme provider. Pass localized labels from the page and keep essential content in the DOM.

```tsx
"use client";
import { PixelSceneStage, usePixelSceneStage } from "../pixel-scene/stage";

const load = () => import("./descriptor");

export function Maintenance({ pause, resume }: { pause: string; resume: string }) {
  const { root, ...stage } = usePixelSceneStage(load, undefined);
  return <section ref={root} className="relative h-[100dvh]">
    <PixelSceneStage stage={stage} aria-hidden="true" className="absolute inset-0 h-full w-full"
      pauseLabel={stage.paused ? resume : pause} pauseProps={{ className: "absolute right-4 top-4" }} />
  </section>;
}
```

Use `observe(element)` for extra size dependencies and `signal` for native event listeners. Release other resources in `destroy`. For a finite loop, reset the pose in `replay`, return `"loop"` from `advance` at its boundary, and bind a replay button to `stage.replay`. A replay started while paused plays once. Verify dark entry, live theme reversal, reduced motion and route teardown in Chrome.
