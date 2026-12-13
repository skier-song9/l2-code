import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { msg } from "gt-react";
import { useSyncExternalStore } from "react";

import { toastManager } from "../components/ui/toast";
import {
  readLocalStorageValue,
  useLocalStorage,
  writeLocalStorageValue,
} from "../hooks/useLocalStorage";
import { m } from "../i18n/messages";
import {
  BoardLayout,
  type BoardSide,
  type BoardZone,
  hasBoardPane,
  MAX_BOARD_PANES,
  normalizeBoard,
  placeBoardPane,
  removeBoardPane,
  swapBoardPane,
} from "./board.logic";

const STORAGE_KEY = "l2code:board";
const EMPTY: BoardLayout = [];

export function useBoardLayout(): BoardLayout {
  return useLocalStorage(STORAGE_KEY, EMPTY, BoardLayout)[0];
}

export const readBoardLayout = () => readLocalStorageValue(STORAGE_KEY, EMPTY, BoardLayout);
export const writeBoardLayout = (layout: BoardLayout) =>
  writeLocalStorageValue(STORAGE_KEY, normalizeBoard(layout), EMPTY, BoardLayout);

export const isOnBoard = (ref: ScopedThreadRef) => hasBoardPane(readBoardLayout(), ref);

function warnBoardFull() {
  toastManager.add({
    type: "warning",
    title: m(msg`The board holds up to ${{ count: MAX_BOARD_PANES }} sessions`),
    description: m(msg("Take a session off the board to add another.")),
  });
}

/**
 * Lays `ref` out at `zone` of `anchor`: a side splits the anchor's space, the center trades
 * places with it. A null anchor appends a column. False when the board is full.
 */
export function placeOnBoard(
  ref: ScopedThreadRef,
  anchor: ScopedThreadRef | null,
  zone: BoardZone,
): boolean {
  const layout = readBoardLayout();
  if (zone === "center" && anchor !== null) {
    writeBoardLayout(swapBoardPane(layout, ref, anchor));
    return true;
  }
  const next = placeBoardPane(layout, ref, anchor, zone === "center" ? "right" : zone);
  if (next === null) {
    if (!hasBoardPane(layout, ref)) warnBoardFull();
    return false;
  }
  writeBoardLayout(next);
  return true;
}

/** Splits a thread shown alone with `ref`, putting both on the board. */
export function splitWithOnBoard(
  shown: ScopedThreadRef,
  ref: ScopedThreadRef,
  side: BoardSide,
): boolean {
  const layout = readBoardLayout();
  const withShown = hasBoardPane(layout, shown)
    ? layout
    : placeBoardPane(layout, shown, null, "right");
  const next = withShown && placeBoardPane(withShown, ref, shown, side);
  if (!next) {
    warnBoardFull();
    return false;
  }
  writeBoardLayout(next);
  return true;
}

export function removeFromBoard(ref: ScopedThreadRef) {
  writeBoardLayout(removeBoardPane(readBoardLayout(), ref));
}

/** The board thread shown alone, by its key, until the route leaves it. */
let fullView: string | null = null;
const listeners = new Set<() => void>();

export function setBoardFullView(ref: ScopedThreadRef | null) {
  const next = ref === null ? null : scopedThreadKey(ref);
  if (next === fullView) return;
  fullView = next;
  for (const listener of listeners) listener();
}

export function useBoardFullView(): string | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => fullView,
    () => null,
  );
}
