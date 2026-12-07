import { describe, expect, it } from "vitest";

import { initialPackReveal as closed, packRevealReducer as reduce } from "../packReveal";

const open = { type: "open", reducedMotion: false } as const;
const tearing = reduce(closed, open);
const tearDone = { type: "tearDone", run: tearing.run, cardCount: 2 } as const;
const first = reduce(tearing, tearDone);
const advance = { type: "advance", cardCount: 2 } as const;
const last = reduce(first, advance);
const showAll = { type: "showAll", cardCount: 2 } as const;
const skip = { type: "skip" } as const;
const finishFan = { type: "finishFan" } as const;

describe("packRevealReducer", () => {
  it("opens once, reveals the first card automatically and advances to animated settlement", () => {
    expect(tearing).toMatchObject({ phase: "tearing", run: closed.run + 1 });
    expect(first).toMatchObject({ phase: "stepping", step: 0 });
    expect(last).toMatchObject({ phase: "stepping", step: 1 });
    const done = reduce(last, advance);
    expect(done).toMatchObject({ phase: "done", fanFrom: null, settle: "animated" });
    expect(reduce(done, advance)).toBe(done);
  });

  it("fans only cards which have not been shown", () => {
    expect(reduce(tearing, showAll)).toMatchObject({ phase: "done", fanFrom: 0, settle: "animated" });
    expect(reduce(first, showAll)).toMatchObject({ phase: "done", fanFrom: 1, settle: "animated" });
    expect(reduce(last, showAll)).toMatchObject({ phase: "done", fanFrom: null, settle: "animated" });
  });

  it.each([closed, tearing, first, last])("skips from $phase to instant settlement", (state) => {
    expect(reduce(state, skip)).toMatchObject({ phase: "done", fanFrom: null, settle: "instant" });
  });

  it("opens immediately with reduced motion and handles an empty pack", () => {
    expect(reduce(closed, { ...open, reducedMotion: true })).toMatchObject({
      phase: "done", run: closed.run + 1, fanFrom: null, settle: "instant",
    });
    expect(reduce(tearing, { ...tearDone, cardCount: 0 })).toMatchObject({ phase: "done" });
  });

  it("finishes the fan naturally or settles it immediately when skipped", () => {
    const fan = reduce(first, showAll);
    expect(reduce(fan, { type: "fanDone", run: fan.run })).toMatchObject({ fanFrom: null, settle: "animated" });
    expect(reduce(fan, { type: "fanDone", run: fan.run - 1 })).toBe(fan);
    expect(reduce(fan, finishFan)).toMatchObject({ fanFrom: null, settle: "instant" });
    expect(reduce(fan, skip)).toBe(fan);
    expect(reduce(fan, showAll)).toBe(fan);
  });

  it("resets the pack and rejects stale completions after Skip and during the next run", () => {
    const skipped = reduce(tearing, skip);
    expect(reduce(skipped, tearDone)).toBe(skipped);
    const reset = reduce(skipped, { type: "reset" });
    expect(reset).toEqual({ ...closed, run: skipped.run + 1 });
    const next = reduce(reset, open);
    expect(next.run).toBe(reset.run + 1);
    expect(reduce(next, tearDone)).toBe(next);
    expect(reduce(next, { ...tearDone, run: next.run }).phase).toBe("stepping");
  });

  it("ignores actions outside their phases", () => {
    for (const action of [advance, showAll, tearDone, finishFan]) expect(reduce(closed, action)).toBe(closed);
    for (const action of [open, advance, finishFan]) expect(reduce(tearing, action)).toBe(tearing);
    for (const action of [open, tearDone, finishFan]) expect(reduce(first, action)).toBe(first);
  });
});
