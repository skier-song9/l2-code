import { ScopedThreadRef } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

/** Sizes are flex weights, relative to their siblings. */
export const BoardPane = Schema.Struct({ ref: ScopedThreadRef, size: Schema.Number });
export type BoardPane = typeof BoardPane.Type;
export const BoardColumn = Schema.Struct({ size: Schema.Number, panes: Schema.Array(BoardPane) });
export type BoardColumn = typeof BoardColumn.Type;
/** Threads laid out in the center: columns left to right, each a stack top to bottom. */
export const BoardLayout = Schema.Array(BoardColumn);
export type BoardLayout = typeof BoardLayout.Type;

export const Board = Schema.Struct({
  id: Schema.String,
  /** Names the board until the user does: "Board 2". */
  number: Schema.Number,
  name: Schema.NullOr(Schema.String),
  layout: BoardLayout,
});
export type Board = typeof Board.Type;
/** There is always at least one board. */
export const Boards = Schema.Struct({ activeId: Schema.String, boards: Schema.Array(Board) });
export type Boards = typeof Boards.Type;

/** Each pane is a live chat, so the count stays small. */
export const MAX_BOARD_PANES = 6;
/** A share below this would leave a pane too small to read. */
const MIN_SHARE = 0.15;

export type BoardSide = "left" | "right" | "top" | "bottom";
export type BoardZone = BoardSide | "center";

export const sameRef = (left: ScopedThreadRef, right: ScopedThreadRef) =>
  left.environmentId === right.environmentId && left.threadId === right.threadId;

const boardPaneCount = (layout: BoardLayout) =>
  layout.reduce((count, column) => count + column.panes.length, 0);

export const hasBoardPane = (layout: BoardLayout, ref: ScopedThreadRef) =>
  layout.some((column) => column.panes.some((pane) => sameRef(pane.ref, ref)));

export const boardRefs = (layout: BoardLayout) =>
  layout.flatMap((column) => column.panes.map((pane) => pane.ref));

/**
 * Scales sizes so siblings sum to 1. Flex grows only by the sum of its weights when that is
 * below 1, so a layout that lost a column would otherwise leave empty space.
 */
export function normalizeBoard(layout: BoardLayout): BoardLayout {
  const scale = <T extends { readonly size: number }>(items: ReadonlyArray<T>) => {
    const total = items.reduce((sum, item) => sum + item.size, 0);
    return total > 0 ? items.map((item) => ({ ...item, size: item.size / total })) : items;
  };
  return scale(layout).map((column) => ({ ...column, panes: scale(column.panes) }));
}

export function removeBoardPane(layout: BoardLayout, ref: ScopedThreadRef): BoardLayout {
  return layout
    .map((column) => ({ ...column, panes: column.panes.filter((p) => !sameRef(p.ref, ref)) }))
    .filter((column) => column.panes.length > 0);
}

/**
 * Splits the anchor pane's space with `ref` on `side`, moving `ref` when it is already shown. A
 * null anchor appends a column. Returns null when a new pane would pass MAX_BOARD_PANES or the
 * anchor is the pane itself.
 */
export function placeBoardPane(
  layout: BoardLayout,
  ref: ScopedThreadRef,
  anchor: ScopedThreadRef | null,
  side: BoardSide,
): BoardLayout | null {
  if (anchor !== null && sameRef(anchor, ref)) return null;
  if (!hasBoardPane(layout, ref) && boardPaneCount(layout) >= MAX_BOARD_PANES) return null;
  const rest = removeBoardPane(layout, ref);
  const columnIndex =
    anchor === null
      ? -1
      : rest.findIndex((column) => column.panes.some((pane) => sameRef(pane.ref, anchor)));
  if (columnIndex === -1) {
    const size = rest.length === 0 ? 1 : rest.reduce((sum, c) => sum + c.size, 0) / rest.length;
    return [...rest, { size, panes: [{ ref, size: 1 }] }];
  }
  const column = rest[columnIndex]!;
  if (side === "left" || side === "right") {
    const half = column.size / 2;
    const added = { size: half, panes: [{ ref, size: 1 }] };
    const kept = { ...column, size: half };
    const pair = side === "left" ? [added, kept] : [kept, added];
    return [...rest.slice(0, columnIndex), ...pair, ...rest.slice(columnIndex + 1)];
  }
  const paneIndex = column.panes.findIndex((pane) => sameRef(pane.ref, anchor!));
  const target = column.panes[paneIndex]!;
  const half = target.size / 2;
  const pair =
    side === "top"
      ? [
          { ref, size: half },
          { ...target, size: half },
        ]
      : [
          { ...target, size: half },
          { ref, size: half },
        ];
  const panes = [
    ...column.panes.slice(0, paneIndex),
    ...pair,
    ...column.panes.slice(paneIndex + 1),
  ];
  return rest.map((entry, index) => (index === columnIndex ? { ...entry, panes } : entry));
}

/**
 * Puts `ref` where `target` is. When `ref` is already shown the two trade places; otherwise it
 * takes over the target's pane.
 */
export function swapBoardPane(
  layout: BoardLayout,
  ref: ScopedThreadRef,
  target: ScopedThreadRef,
): BoardLayout {
  if (sameRef(ref, target)) return layout;
  const shown = hasBoardPane(layout, ref);
  return layout.map((column) => ({
    ...column,
    panes: column.panes.map((pane) =>
      sameRef(pane.ref, target)
        ? { ...pane, ref }
        : shown && sameRef(pane.ref, ref)
          ? { ...pane, ref: target }
          : pane,
    ),
  }));
}

/**
 * Gives two neighbours `share` and `1 - share` of their combined size: columns `index` and
 * `index + 1`, or with `column` the panes `index` and `index + 1` in that column.
 */
export function resizeBoardPair(
  layout: BoardLayout,
  target: { readonly column?: number; readonly index: number },
  share: number,
): BoardLayout {
  const clamped = Math.min(1 - MIN_SHARE, Math.max(MIN_SHARE, share));
  const split = <T extends { readonly size: number }>(items: ReadonlyArray<T>) => {
    const first = items[target.index];
    const second = items[target.index + 1];
    if (!first || !second) return items;
    const total = first.size + second.size;
    return items.map((item, at) =>
      at === target.index
        ? { ...item, size: total * clamped }
        : at === target.index + 1
          ? { ...item, size: total * (1 - clamped) }
          : item,
    );
  };
  if (target.column === undefined) return split(layout);
  return layout.map((column, at) =>
    at === target.column ? { ...column, panes: split(column.panes) } : column,
  );
}

export const activeBoard = ({ activeId, boards }: Boards): Board =>
  boards.find((board) => board.id === activeId) ?? boards[0]!;

/** The board to show a session on: the active one if it is there, else any that has it. */
export const boardShowing = (boards: Boards, ref: ScopedThreadRef): Board | undefined =>
  [activeBoard(boards), ...boards.boards].find((board) => hasBoardPane(board.layout, ref));

const mapBoard = (boards: Boards, id: string, change: (board: Board) => Board): Boards => ({
  ...boards,
  boards: boards.boards.map((board) => (board.id === id ? change(board) : board)),
});

export const withBoardLayout = (boards: Boards, layout: BoardLayout): Boards =>
  mapBoard(boards, activeBoard(boards).id, (board) => ({ ...board, layout }));

/** A blank name gives the board its number back. */
export const withBoardName = (boards: Boards, id: string, name: string): Boards =>
  mapBoard(boards, id, (board) => ({ ...board, name: name.trim() || null }));

export const withNewBoard = ({ boards }: Boards, id: string): Boards => ({
  activeId: id,
  boards: [
    ...boards,
    { id, number: Math.max(...boards.map((board) => board.number)) + 1, name: null, layout: [] },
  ],
});

/** Deleting the active board shows its neighbor. The last board stays. */
export function withoutBoard(boards: Boards, id: string): Boards {
  const index = boards.boards.findIndex((board) => board.id === id);
  if (index === -1 || boards.boards.length === 1) return boards;
  const rest = boards.boards.filter((board) => board.id !== id);
  const activeId = activeBoard(boards).id;
  return {
    activeId: activeId === id ? rest[Math.min(index, rest.length - 1)]!.id : activeId,
    boards: rest,
  };
}
