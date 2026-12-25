import { ApiError } from "./api-error.mts";

export function createPresenceSchedule(now = Date.now, shared?: { read(): number; write(next: number): void }) {
  let active: { identity: string; next: number; failures: number; controller?: AbortController; pending?: Promise<void> } | undefined;
  function reset() {
    active?.controller?.abort();
    active = undefined;
  }
  async function touch(identity: string, send: (signal: AbortSignal) => Promise<void>) {
    if (active?.identity !== identity) {
      reset();
      active = { identity, next: 0, failures: 0 };
    }
    const state = active;
    state.next = Math.max(state.next, shared?.read() ?? 0);
    if (state.pending) await state.pending;
    else if (now() >= state.next) {
      const controller = state.controller = new AbortController();
      // Reserve a slot before sending so a reload cannot race its own request.
      shared?.write(now() + 60_000);
      state.pending = send(controller.signal).then(() => {
        state.failures = 0;
        state.next = now() + 60_000;
      }).catch(reason => {
        const retry = reason instanceof ApiError ? reason.retryAfter : 0;
        const delay = retry || Math.min(300, 15 * 2 ** Math.min(state.failures, 5));
        state.next = now() + delay * 1000;
        state.failures++;
      }).finally(() => {
        if (!controller.signal.aborted) shared?.write(state.next);
        state.controller = state.pending = undefined;
      });
      await state.pending;
    }
    return Math.min(2_147_000_000, Math.max(0, state.next - now()));
  }
  return { touch, reset };
}
