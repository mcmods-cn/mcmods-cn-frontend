// Coalesce camera, texture, resize and animation updates into one pending frame.
export function createRenderFrames(draw: (time: number) => boolean) {
  let frame: number | undefined;
  let disposed = false;
  function request() {
    if (disposed || frame !== undefined) return;
    frame = requestAnimationFrame(time => {
      frame = undefined;
      if (draw(time)) request();
    });
  }
  function dispose() {
    disposed = true;
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
  }
  return { request, dispose };
}
