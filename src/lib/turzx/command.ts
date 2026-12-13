import "server-only";

import type { TurzxViewId } from "./catalog";

/** One-shot view command for the desk renderer (`turzx/turzx.py`).
 *
 *  The renderer polls `GET /api/turzx/state` every few seconds and rotates its
 *  own views on a dwell timer; it has no input channel of its own. This module
 *  is that channel: `turzxNext()` / `turzxShow(id)` bump a monotonic `seq`, the
 *  state route echoes the latest command, and the renderer applies it exactly
 *  once, when it sees a `seq` it has not handled yet. In-memory on purpose:
 *  it is a transient nudge, not a preference, so it must not survive the poll
 *  that consumes it or be persisted anywhere. */
export type TurzxCmd = { seq: number; mode: "next" | "show"; view?: TurzxViewId; at: number };

// Survives a dev-server hot reload so `seq` never goes backwards.
declare global {
  // eslint-disable-next-line no-var
  var __vmuiTurzxCmd__: { seq: number; last: TurzxCmd | null } | undefined;
}

const state = (globalThis.__vmuiTurzxCmd__ ??= { seq: 0, last: null });

function emit(mode: "next" | "show", view?: TurzxViewId): TurzxCmd {
  const cmd: TurzxCmd = { seq: ++state.seq, mode, at: Date.now(), ...(view ? { view } : {}) };
  state.last = cmd;
  return cmd;
}

/** Advance the desk screen to its next enabled view. */
export const turzxNext = (): TurzxCmd => emit("next");

/** Jump the desk screen straight to one view (e.g. `pi` for the Pi's stats). */
export const turzxShow = (view: TurzxViewId): TurzxCmd => emit("show", view);

/** The latest command, or null before the first one. Echoed by the state route. */
export const currentTurzxCmd = (): TurzxCmd | null => state.last;
