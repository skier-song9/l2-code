import type { EnvironmentId, ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  activeBoard,
  type BoardLayout,
  type Boards,
  boardShowing,
  boardRefs,
  MAX_BOARD_PANES,
  normalizeBoard,
  placeBoardPane,
  resizeBoardPair,
  swapBoardPane,
  withBoardLayout,
  withNewBoard,
  withoutBoard,
} from "./board.logic";

const ref = (id: string): ScopedThreadRef => ({
  environmentId: "env" as EnvironmentId,
  threadId: id as ThreadId,
});
const ids = (layout: BoardLayout) => layout.map((c) => c.panes.map((p) => p.ref.threadId));

describe("board layout", () => {
  it("splits the anchor's space and moves a pane already shown", () => {
    const one = placeBoardPane([], ref("a"), null, "right")!;
    const two = placeBoardPane(one, ref("b"), ref("a"), "right")!;
    expect(two.map((c) => c.size)).toEqual([0.5, 0.5]);
    const stacked = placeBoardPane(two, ref("b"), ref("a"), "bottom")!;
    expect(ids(stacked)).toEqual([["a", "b"]]);
    expect(stacked[0]!.panes.map((p) => p.size)).toEqual([0.5, 0.5]);
    expect(placeBoardPane(stacked, ref("a"), ref("a"), "left")).toBeNull();
  });

  it("refuses a new pane on a full board", () => {
    let layout: BoardLayout = [];
    for (let i = 0; i < MAX_BOARD_PANES; i++)
      layout = placeBoardPane(layout, ref(`t${i}`), null, "right")!;
    expect(placeBoardPane(layout, ref("extra"), null, "right")).toBeNull();
    expect(placeBoardPane(layout, ref("t0"), ref("t1"), "bottom")).not.toBeNull();
  });

  it("swaps shown panes and replaces with an unshown one", () => {
    const layout = placeBoardPane(
      placeBoardPane([], ref("a"), null, "right")!,
      ref("b"),
      ref("a"),
      "right",
    )!;
    expect(boardRefs(swapBoardPane(layout, ref("b"), ref("a"))).map((r) => r.threadId)).toEqual([
      "b",
      "a",
    ]);
    expect(boardRefs(swapBoardPane(layout, ref("c"), ref("a"))).map((r) => r.threadId)).toEqual([
      "c",
      "b",
    ]);
  });

  it("fills the space again after a column leaves", () => {
    const layout = normalizeBoard([
      { size: 0.25, panes: [{ ref: ref("a"), size: 1 }] },
      {
        size: 0.25,
        panes: [
          { ref: ref("b"), size: 0.2 },
          { ref: ref("c"), size: 0.3 },
        ],
      },
    ]);
    expect(layout.map((c) => c.size)).toEqual([0.5, 0.5]);
    expect(layout[1]!.panes.map((p) => p.size)).toEqual([0.4, 0.6]);
  });

  it("clamps a resize so neither neighbour vanishes", () => {
    const layout = placeBoardPane(
      placeBoardPane([], ref("a"), null, "right")!,
      ref("b"),
      ref("a"),
      "right",
    )!;
    expect(resizeBoardPair(layout, { index: 0 }, 0.99).map((c) => c.size)).toEqual([
      0.85, 0.15000000000000002,
    ]);
  });
});

describe("several boards", () => {
  const one: Boards = {
    activeId: "1",
    boards: [
      { id: "1", number: 1, name: null, layout: placeBoardPane([], ref("a"), null, "right")! },
    ],
  };
  const two = withBoardLayout(withNewBoard(one, "2"), placeBoardPane([], ref("b"), null, "right")!);

  it("changes only the active board", () => {
    expect(two.boards.map((board) => ids(board.layout))).toEqual([[["a"]], [["b"]]]);
  });

  it("shows a session on the board that has it, the active one first", () => {
    expect(boardShowing(two, ref("a"))?.id).toBe("1");
    expect(boardShowing(two, ref("c"))).toBeUndefined();
    const both = withBoardLayout(two, placeBoardPane([], ref("a"), null, "right")!);
    expect(boardShowing(both, ref("a"))?.id).toBe("2");
  });

  it("deletes to a neighbor, keeps the last board, and reuses no shown number", () => {
    const left = withoutBoard(two, "2");
    expect(activeBoard(left).id).toBe("1");
    expect(withoutBoard(left, "1")).toBe(left);
    expect(withNewBoard(withoutBoard(two, "1"), "3").boards.map((b) => b.number)).toEqual([2, 3]);
  });
});
