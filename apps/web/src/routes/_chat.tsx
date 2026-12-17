import { Outlet, createFileRoute, redirect, useMatch } from "@tanstack/react-router";

import { ThreadRouteView } from "../components/ThreadRouteView";
import { GlobalVoiceInputIndicator } from "../components/chat/GlobalVoiceInputIndicator";
import { isAppModalPage } from "../components/sidebar/mainAppLocation";
import { SidebarInset } from "../components/ui/sidebar";
import { resolveThreadRouteTarget } from "../threadRoutes";
import { retainThreadFindForRoute } from "../components/chat/threadFindStore";
import { ThreadLinkPrompt } from "../components/promptLinks/ThreadLinkPrompt";
import { useShownThreadRouteTarget } from "../hooks/useShownThreadRouteTarget";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { useEffect } from "react";
import { activeBoard, boardShowing } from "../board/board.logic";
import { setActiveBoard, setBoardFullView, useBoardFullView, useBoards } from "../board/boardStore";
import { BoardFullViewChrome, WorkspaceBoard } from "../components/board/WorkspaceBoard";

function ChatRouteLayout() {
  // Render both routes here so draft promotion keeps the same ChatView mounted.
  const { shownTarget, modalOpen } = useShownThreadRouteTarget();
  const boards = useBoards();
  const onBoardRoute = useMatch({ from: "/_chat/board", shouldThrow: false }) !== undefined;
  const fullView = useBoardFullView();
  const shownRef = shownTarget?.kind === "server" ? shownTarget.threadRef : null;
  const shownKey = shownRef === null ? null : scopedThreadKey(shownRef);
  // A board session shown alone stays alone only while the route is on it.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- releases the module-level full-view choice once the router leaves that thread
  useEffect(() => {
    if (shownKey === null || shownKey !== fullView) setBoardFullView(null);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- runs on route changes only, so choosing full view before navigating survives
  }, [shownKey]);
  const active = activeBoard(boards);
  const showing = shownRef === null ? undefined : boardShowing(boards, shownRef);
  const board =
    shownRef !== null
      ? fullView === shownKey
        ? undefined
        : showing
      : shownTarget === null && !modalOpen && (onBoardRoute || active.layout.length > 0)
        ? active
        : undefined;
  const showingId = showing?.id;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a link, an alert or Back can open a session of another board, and edits then belong to that board
  useEffect(() => {
    if (showingId !== undefined) setActiveBoard(showingId);
  }, [showingId]);
  return (
    <>
      {shownTarget?.kind === "server" && !modalOpen ? (
        <ThreadLinkPrompt threadRef={shownTarget.threadRef} />
      ) : null}
      {board ? (
        <WorkspaceBoard
          // Boards can share a session, whose terminal must not move between two layouts.
          key={board.id}
          layout={board.layout}
          focusRef={shownRef}
          background={modalOpen}
        />
      ) : shownTarget ? (
        <ThreadRouteView
          target={shownTarget}
          background={modalOpen}
          chrome={modalOpen ? null : <BoardFullViewChrome shownRef={shownRef} />}
        />
      ) : modalOpen ? (
        <SidebarInset className="h-dvh" />
      ) : (
        <Outlet />
      )}
      {modalOpen ? <Outlet /> : null}
      <GlobalVoiceInputIndicator hidden={modalOpen} />
    </>
  );
}

export const Route = createFileRoute("/_chat")({
  beforeLoad: async ({ context, location }) => {
    if (
      context.authGateState.status !== "authenticated" &&
      context.authGateState.status !== "hosted-static"
    ) {
      throw redirect({ to: "/pair", replace: true });
    }
    return { appModalPage: isAppModalPage(location.pathname) };
  },
  component: ChatRouteLayout,
  // Every match carries the whole location's params, so this layout sees the thread route's too.
  onEnter: ({ context, params }) => retainThreadFindForRouteMatch(context.appModalPage, params),
  onStay: ({ context, params }) => retainThreadFindForRouteMatch(context.appModalPage, params),
  onLeave: () => retainThreadFindForRoute({ modalPage: false, threadRef: null }),
});

function retainThreadFindForRouteMatch(
  modalPage: boolean,
  params: Partial<Record<"environmentId" | "threadId", string>>,
) {
  const target = resolveThreadRouteTarget(params);
  retainThreadFindForRoute({
    modalPage,
    threadRef: target?.kind === "server" ? target.threadRef : null,
  });
}
