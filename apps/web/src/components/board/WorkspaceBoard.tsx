import { CliSessionOrChat } from "../CliSessionPane";
import { CliOutputsButton } from "../cliSession/CliSidePanel";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { GripVerticalIcon, LayoutGridIcon, Maximize2Icon, XIcon } from "lucide-react";
import {
  type CSSProperties,
  Fragment,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useRef,
  useState,
} from "react";

import {
  activeBoard,
  type BoardLayout,
  type BoardSide,
  type BoardZone,
  boardRefs,
  hasBoardPane,
  normalizeBoard,
  resizeBoardPair,
  sameRef,
} from "../../board/board.logic";
import {
  placeOnBoard,
  readBoardLayout,
  removeFromBoard,
  setBoardFullView,
  splitWithOnBoard,
  useBoards,
  writeBoardLayout,
} from "../../board/boardStore";
import { ComposerHandleContext } from "../../composerHandleContext";
import type { SideChatParentPanel } from "../../lib/sideChatPane";
import { useQuietThreadShell } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useEnvironmentShellHasSnapshot } from "../../state/shell";
import { textDirection } from "../../textDirection";
import { useThreadPopout } from "../../threadPopoutStore";
import { buildThreadRouteParams } from "../../threadRoutes";
import ChatView from "../ChatView";
import { PoppedOutThreadState } from "../ThreadPopoutHost";
import { BackgroundThreadContext } from "../chat/backgroundThread";
import {
  dropThreadContext,
  endThreadContextDrag,
  moveThreadContextDrag,
  threadContextDropTargetProps,
  useThreadContextDrop,
  useThreadContextDragGhost,
} from "../chat/threadContextDrag";
import type { ThreadContextDropRef } from "../chat/threadContextDrop.logic";
import { Button } from "../ui/button";
import { SidebarInset } from "../ui/sidebar";

const PANE_DRAG_DISTANCE = 4;
/** Below these a chat is unreadable, so the board scrolls instead of squeezing a pane. */
const MIN_COLUMN_WIDTH = 280;
const MIN_PANE_HEIGHT = 180;

function useOpenThread() {
  const navigate = useNavigate();
  return (ref: ScopedThreadRef | null) =>
    ref === null
      ? void navigate({ to: "/board" })
      : void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) });
}

const toRef = (ref: ThreadContextDropRef): ScopedThreadRef => ({
  environmentId: ref.environmentId,
  threadId: ref.threadId,
});

/**
 * The center of the window as a board of sessions, each a full chat with its own composer.
 * Columns sit left to right and stack top to bottom; a pane's header drags it onto another pane,
 * and a session dragged from the list lands the same way.
 */
export function WorkspaceBoard(props: {
  readonly layout: BoardLayout;
  readonly focusRef: ScopedThreadRef | null;
  readonly background?: boolean;
}) {
  const { layout } = props;
  const gt = useGT();
  const openThread = useOpenThread();
  const dragging = useThreadContextDragGhost() !== null;
  const [resize, setResize] = useState<{
    column?: number;
    index: number;
    share: number;
  } | null>(null);
  const shown = normalizeBoard(
    resize === null ? layout : resizeBoardPair(layout, resize, resize.share),
  );

  const startResize = (
    event: ReactPointerEvent<HTMLElement>,
    target: { column?: number; index: number },
    vertical: boolean,
  ) => {
    if (event.button !== 0) return;
    const handle = event.currentTarget;
    const before = handle.previousElementSibling?.getBoundingClientRect();
    const after = handle.nextElementSibling?.getBoundingClientRect();
    if (!before || !after) return;
    const start = vertical ? event.clientX : event.clientY;
    const first = vertical ? before.width : before.height;
    const total = first + (vertical ? after.width : after.height);
    let share = first / total;
    handle.setPointerCapture(event.pointerId);
    // The sizes stay local while dragging and are stored once, on release.
    const move = (moveEvent: PointerEvent) => {
      const at = vertical ? moveEvent.clientX : moveEvent.clientY;
      const min = Math.min(0.5, (vertical ? MIN_COLUMN_WIDTH : MIN_PANE_HEIGHT) / total);
      share = Math.min(1 - min, Math.max(min, (first + at - start) / total));
      setResize({ ...target, share });
    };
    const end = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
      setResize(null);
      writeBoardLayout(resizeBoardPair(readBoardLayout(), target, share));
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  };

  return (
    <SidebarInset
      className="h-svh min-h-0 overflow-hidden overscroll-y-none md:h-dvh"
      inert={props.background}
    >
      <div data-workspace-board className="flex min-h-0 flex-1 gap-1 overflow-auto p-1">
        {shown.map((column, columnIndex) => (
          <BoardColumnView
            // Keyed by its first pane, so a pane stacked below keeps this column's chats mounted.
            key={column.panes[0] ? scopedThreadKey(column.panes[0].ref) : columnIndex}
            column={column}
            columnIndex={columnIndex}
            isLast={columnIndex === shown.length - 1}
            focusRef={props.focusRef}
            dragging={dragging}
            onResizeStart={startResize}
          />
        ))}
        {shown.length === 0 ? (
          <div className="relative flex flex-1 items-center justify-center rounded-lg border border-dashed">
            <p className="px-6 text-center text-sm text-muted-foreground">
              {gt`Drag a session from the list onto this board.`}
            </p>
            {dragging ? (
              <DropZone
                zone="right"
                area={{ inset: 0 }}
                preview={{ inset: 0 }}
                onDrop={(refs) => {
                  const dropped = refs[0];
                  if (dropped && placeOnBoard(toRef(dropped), null, "right")) {
                    openThread(toRef(dropped));
                  }
                }}
              />
            ) : null}
          </div>
        ) : null}
      </div>
    </SidebarInset>
  );
}

function BoardColumnView(props: {
  readonly column: BoardLayout[number];
  readonly columnIndex: number;
  readonly isLast: boolean;
  readonly focusRef: ScopedThreadRef | null;
  readonly dragging: boolean;
  readonly onResizeStart: (
    event: ReactPointerEvent<HTMLElement>,
    target: { column?: number; index: number },
    vertical: boolean,
  ) => void;
}) {
  const gt = useGT();
  const { column, columnIndex } = props;
  return (
    <>
      <div
        className="flex min-h-0 flex-col gap-1"
        style={{ flex: `${column.size} 1 0px`, minWidth: MIN_COLUMN_WIDTH }}
      >
        {column.panes.map((pane, paneIndex) => {
          const key = scopedThreadKey(pane.ref);
          return (
            <Fragment key={key}>
              <BoardPaneView
                threadRef={pane.ref}
                size={pane.size}
                focused={props.focusRef !== null && sameRef(props.focusRef, pane.ref)}
                dragging={props.dragging}
              />
              {paneIndex < column.panes.length - 1 ? (
                <div
                  role="separator"
                  aria-orientation="horizontal"
                  aria-label={gt`Resize session`}
                  className="-my-1 h-2 shrink-0 cursor-row-resize touch-none rounded-full hover:bg-primary/30"
                  onPointerDown={(event) =>
                    props.onResizeStart(event, { column: columnIndex, index: paneIndex }, false)
                  }
                />
              ) : null}
            </Fragment>
          );
        })}
      </div>
      {props.isLast ? null : (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={gt`Resize session`}
          className="-mx-1 w-2 shrink-0 cursor-col-resize touch-none rounded-full hover:bg-primary/30"
          onPointerDown={(event) => props.onResizeStart(event, { index: columnIndex }, true)}
        />
      )}
    </>
  );
}

function BoardPaneView(props: {
  readonly threadRef: ScopedThreadRef;
  readonly size: number;
  readonly focused: boolean;
  readonly dragging: boolean;
}) {
  const { threadRef, focused } = props;
  const gt = useGT();
  const openThread = useOpenThread();
  const sectionRef = useRef<HTMLElement | null>(null);
  const shell = useQuietThreadShell(threadRef);
  const snapshotLoaded = useEnvironmentShellHasSnapshot(threadRef.environmentId);
  const poppedOut = useThreadPopout(threadRef) !== undefined;
  const title = shell?.title ?? gt`Thread`;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves keyboard focus into the pane the route names, unless it already holds focus
  useEffect(() => {
    const section = sectionRef.current;
    if (!focused || !section || section.contains(section.ownerDocument.activeElement)) return;
    section.querySelector<HTMLElement>('[contenteditable="true"], textarea')?.focus();
  }, [focused]);

  const showAlone = () => {
    setBoardFullView(threadRef);
    if (!focused) openThread(threadRef);
  };
  const close = () => {
    removeFromBoard(threadRef);
    if (focused) openThread(boardRefs(readBoardLayout())[0] ?? null);
  };
  const panel: SideChatParentPanel = {
    hostRef: threadRef,
    openToolDiff: showAlone,
    runShellCommand: showAlone,
  };
  const startDrag = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0 || (event.target as HTMLElement).closest("button")) return;
    const handle = event.currentTarget;
    const start = { x: event.clientX, y: event.clientY };
    let active = false;
    handle.setPointerCapture(event.pointerId);
    const move = (moveEvent: PointerEvent) => {
      const point = { x: moveEvent.clientX, y: moveEvent.clientY };
      if (!active && Math.hypot(point.x - start.x, point.y - start.y) < PANE_DRAG_DISTANCE) return;
      active = true;
      moveThreadContextDrag(point, { title, count: 1 });
    };
    const finish = (drop: PointerEvent | null) => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", cancel);
      if (active && drop) {
        dropThreadContext({ x: drop.clientX, y: drop.clientY }, [{ ...threadRef, title }]);
      }
      endThreadContextDrag();
    };
    const up = (upEvent: PointerEvent) => finish(upEvent);
    const cancel = () => finish(null);
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", cancel);
  };
  const dropOnPane = (refs: ReadonlyArray<ThreadContextDropRef>, zone: BoardZone) => {
    const dropped = refs[0];
    if (!dropped) return;
    const ref = toRef(dropped);
    if (placeOnBoard(ref, threadRef, zone)) openThread(ref);
  };

  return (
    <section
      ref={sectionRef}
      data-board-pane={scopedThreadKey(threadRef)}
      data-focused={focused || undefined}
      aria-label={title}
      className="relative flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border bg-background data-focused:border-primary/60"
      style={{ flex: `${props.size} 1 0px`, minHeight: MIN_PANE_HEIGHT }}
      onPointerDownCapture={() => {
        if (!focused) openThread(threadRef);
      }}
    >
      <header
        className="flex h-8 shrink-0 cursor-grab touch-none items-center gap-1 border-b pe-1 ps-1.5 active:cursor-grabbing"
        onPointerDown={startDrag}
      >
        <GripVerticalIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <h2 className="min-w-0 flex-1 truncate text-xs font-medium" dir={textDirection(title)}>
          {title}
        </h2>
        <CliOutputsButton threadRef={threadRef} />
        <Button variant="ghost" size="icon-xs" aria-label={gt`Full screen`} onClick={showAlone}>
          <Maximize2Icon />
        </Button>
        <Button variant="ghost" size="icon-xs" aria-label={gt`Take off the board`} onClick={close}>
          <XIcon />
        </Button>
      </header>
      {shell === null ? (
        <p className="p-3 text-xs text-muted-foreground" role="status">
          {snapshotLoaded ? gt`This thread is no longer there.` : gt`Loading the thread…`}
        </p>
      ) : poppedOut ? (
        <PoppedOutThreadState threadRef={threadRef} />
      ) : (
        // The attribute is how the embedded chat knows the keyboard is meant for it.
        <div data-side-chat-pane={threadRef.threadId} className="flex min-h-0 flex-1 flex-col">
          <BackgroundThreadContext value>
            <ComposerHandleContext value={null}>
              <CliSessionOrChat threadRef={threadRef} autoFocus={focused}>
                <ChatView
                  environmentId={threadRef.environmentId}
                  threadId={threadRef.threadId}
                  routeKind="server"
                  embedded={panel}
                />
              </CliSessionOrChat>
            </ComposerHandleContext>
          </BackgroundThreadContext>
        </div>
      )}
      {props.dragging ? <DropZones fraction={0.25} withCenter onDrop={dropOnPane} /> : null}
    </section>
  );
}

const pct = (value: number) => `${value * 100}%`;

/**
 * Drop targets over a box: a band on each side, and optionally its middle. `fraction` is each
 * band's depth. The hovered target previews the half (or the whole) the drop would take.
 */
function DropZones(props: {
  readonly fraction: number;
  readonly withCenter?: boolean;
  readonly onDrop: (refs: ReadonlyArray<ThreadContextDropRef>, zone: BoardZone) => void;
}) {
  const f = props.fraction;
  const span = 1 - 2 * f;
  const zones: ReadonlyArray<[BoardZone, CSSProperties, CSSProperties]> = [
    [
      "left",
      { left: 0, top: 0, bottom: 0, width: pct(f) },
      { left: 0, top: 0, bottom: 0, width: pct(0.5 / f) },
    ],
    [
      "right",
      { right: 0, top: 0, bottom: 0, width: pct(f) },
      { right: 0, top: 0, bottom: 0, width: pct(0.5 / f) },
    ],
    [
      "top",
      { top: 0, left: pct(f), right: pct(f), height: pct(f) },
      { top: 0, height: pct(0.5 / f), left: pct(-f / span), width: pct(1 / span) },
    ],
    [
      "bottom",
      { bottom: 0, left: pct(f), right: pct(f), height: pct(f) },
      { bottom: 0, height: pct(0.5 / f), left: pct(-f / span), width: pct(1 / span) },
    ],
    ...(props.withCenter
      ? [
          ["center", { inset: pct(f) }, { inset: pct(-f / span) }] as [
            BoardZone,
            CSSProperties,
            CSSProperties,
          ],
        ]
      : []),
  ];
  return (
    <div className="pointer-events-none absolute inset-0 z-40">
      {zones.map(([zone, area, preview]) => (
        <DropZone key={zone} zone={zone} area={area} preview={preview} onDrop={props.onDrop} />
      ))}
    </div>
  );
}

function DropZone(props: {
  readonly zone: BoardZone;
  readonly area: CSSProperties;
  readonly preview: CSSProperties;
  readonly onDrop: (refs: ReadonlyArray<ThreadContextDropRef>, zone: BoardZone) => void;
}) {
  const targetRef = useRef<HTMLDivElement | null>(null);
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  useThreadContextDrop(
    targetRef,
    primaryEnvironmentId ?? ("" as EnvironmentId),
    `board-${props.zone}`,
    (refs, isActive) => {
      if (isActive()) props.onDrop(refs, props.zone);
    },
  );
  return (
    <div
      ref={targetRef}
      {...threadContextDropTargetProps()}
      className="group pointer-events-auto absolute"
      style={props.area}
    >
      <div
        className="pointer-events-none absolute hidden rounded-lg bg-primary/15 ring-2 ring-primary ring-inset group-data-thread-context-over:block"
        style={props.preview}
      />
    </div>
  );
}

/**
 * Over a session shown alone: the way back to the board, and edge drops that split it with
 * another session onto the board.
 */
export function BoardFullViewChrome(props: { readonly shownRef: ScopedThreadRef | null }) {
  const gt = useGT();
  const { layout } = activeBoard(useBoards());
  const dragging = useThreadContextDragGhost() !== null;
  const openThread = useOpenThread();
  const { shownRef } = props;
  const backToBoard = () => {
    setBoardFullView(null);
    if (shownRef === null || !hasBoardPane(readBoardLayout(), shownRef)) {
      openThread(boardRefs(readBoardLayout())[0] ?? null);
    }
  };
  const dropBeside = (refs: ReadonlyArray<ThreadContextDropRef>, zone: BoardZone) => {
    const dropped = refs[0];
    if (!dropped || shownRef === null || zone === "center") return;
    const ref = toRef(dropped);
    if (sameRef(ref, shownRef)) return;
    if (splitWithOnBoard(shownRef, ref, zone as BoardSide)) {
      setBoardFullView(null);
      openThread(ref);
    }
  };
  return (
    <>
      {layout.length > 0 ? (
        <div className="fixed top-(--workspace-controls-top) right-(--workspace-controls-right) z-30 flex h-(--workspace-topbar-height) items-center">
          <Button variant="ghost" size="sm" onClick={backToBoard}>
            <LayoutGridIcon />
            {gt`Board`}
          </Button>
        </div>
      ) : null}
      {dragging && shownRef !== null ? <DropZones fraction={0.2} onDrop={dropBeside} /> : null}
    </>
  );
}
