import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { refreshUsageLimits } from "@t3tools/client-runtime/state/usage";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";
import {
  collectLimitAccounts,
  collectLimitPools,
  displayLimitWindows,
  usageLimitDisplayPercent,
} from "@t3tools/shared/usageLimits";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import {
  BellIcon,
  ChevronDownIcon,
  LayoutGridIcon,
  PanelRightCloseIcon,
  PlusIcon,
} from "lucide-react";
import * as Schema from "effect/Schema";
import { type ReactNode, useEffect, useEffectEvent, useState } from "react";

import { addBoard } from "../../board/boardStore";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useClientSettings } from "../../hooks/useSettings";
import { useNowMinute } from "../../hooks/useNowMinute";
import { cn } from "../../lib/utils";
import { type AttentionKind, OTHER_MACHINES_BUCKET } from "../../logicalProjects/attention.logic";
import {
  UNASSIGNED_SELECTION,
  useLogicalProjectSelection,
  useLogicalProjects,
} from "../../logicalProjects/useLogicalProjects";
import { useAttentionGroups } from "../../logicalProjects/waiting";
import { useProjects } from "../../state/entities";
import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { textDirection } from "../../textDirection";
import { buildThreadRouteParams } from "../../threadRoutes";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { BoardList } from "../board/BoardList";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { providerClients } from "../settings/providerDriverMeta";
import { Button } from "../ui/button";
import { RefreshIcon } from "../ui/refresh-icon";
import { ScrollArea } from "../ui/scroll-area";
import { barColor } from "../usage/UsageLimits";
import { TAG_DOT, UNTAGGED_DOT } from "./tagDot";

const KIND_TONE: Record<AttentionKind, string> = {
  approval: "text-warning-foreground",
  input: "text-indigo-600 dark:text-indigo-300",
  request: "text-guest-foreground",
  limited: "text-warning-foreground",
  failed: "text-error-foreground",
  done: "text-success-foreground",
};

function useKindLabel() {
  const gt = useGT();
  return (kind: AttentionKind) => {
    switch (kind) {
      case "approval":
        return gt({ context: "attention: the agent asks for approval" })`Needs approval`;
      case "input":
        return gt({ context: "attention: the agent asks the user a question" })`Needs input`;
      case "request":
        return gt({ context: "attention: a guest sent a request" })`Guest request`;
      case "limited":
        return gt({ context: "attention: the provider hit its usage limit" })`Usage limit`;
      case "failed":
        return gt({ context: "attention: the run failed" })`Failed`;
      case "done":
        return gt({ context: "attention: finished, not yet read" })`Done, unread`;
    }
  };
}

function AttentionRow({
  thread,
  kind,
  folderName,
  nowMs,
  onOpen,
}: {
  readonly thread: EnvironmentThreadShell;
  readonly kind: AttentionKind;
  readonly folderName: string | null;
  readonly nowMs: number;
  readonly onOpen: () => void;
}) {
  const kindLabel = useKindLabel();
  const m = useMessages();
  const age = formatRelativeTimeLabel(thread.updatedAt, nowMs, m);
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full min-w-0 cursor-pointer flex-col gap-0.5 rounded-md px-2 py-1.5 text-start hover:bg-accent/60"
    >
      <span className="truncate text-sm text-foreground" dir={textDirection(thread.title)}>
        {thread.title}
      </span>
      <span className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
        <span className={cn("shrink-0 font-medium", KIND_TONE[kind])}>{kindLabel(kind)}</span>
        {folderName ? (
          <>
            <span aria-hidden>·</span>
            <span className="min-w-0 truncate" dir={textDirection(folderName)}>
              {folderName}
            </span>
          </>
        ) : null}
        {age ? <span className="ms-auto shrink-0 tabular-nums">{age}</span> : null}
      </span>
    </button>
  );
}

function AttentionList({ nowMs }: { readonly nowMs: number }) {
  const gt = useGT();
  const navigate = useNavigate();
  const projects = useLogicalProjects();
  const groups = useAttentionGroups(projects);
  const [selection, setSelection] = useLogicalProjectSelection();
  const folders = useProjects();
  const folderName = (thread: EnvironmentThreadShell) =>
    folders.find(
      (folder) => folder.environmentId === thread.environmentId && folder.id === thread.projectId,
    )?.title ?? null;

  if (groups.length === 0) {
    return (
      <p className="px-3 py-6 text-center text-xs text-muted-foreground">
        <T>Nothing is waiting on you.</T>
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-3 px-1.5 pb-3">
      {groups.map((group) => {
        const label =
          group.project?.name ??
          (group.key === OTHER_MACHINES_BUCKET ? gt`Other machines` : gt`Unassigned`);
        // Opening a thread from another project switches the list to it, so its row is shown.
        const target =
          group.key === OTHER_MACHINES_BUCKET
            ? null
            : group.project
              ? String(group.project.id)
              : UNASSIGNED_SELECTION;
        return (
          <section key={group.key} className="flex flex-col">
            <h3 className="flex items-center gap-2 px-2 py-1 text-xs font-medium text-muted-foreground">
              <span
                className={cn(
                  "size-2 shrink-0 rounded-full",
                  group.project?.tag ? TAG_DOT[group.project.tag] : UNTAGGED_DOT,
                )}
              />
              <span className="min-w-0 truncate" dir={textDirection(label)}>
                {label}
              </span>
              <span className="ms-auto tabular-nums">{group.items.length}</span>
            </h3>
            {group.items.map(({ thread, kind }) => (
              <AttentionRow
                key={`${thread.environmentId}:${thread.id}`}
                thread={thread}
                kind={kind}
                folderName={folderName(thread)}
                nowMs={nowMs}
                onOpen={() => {
                  if (selection !== null && selection !== target) setSelection(target);
                  void navigate({
                    to: "/$environmentId/$threadId",
                    params: buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id)),
                  });
                }}
              />
            ))}
          </section>
        );
      })}
    </div>
  );
}

// refreshUsageLimits holds automatic reads to one per five minutes after the last one ends,
// so a one-minute tick refreshes as soon as that allows.
const LIMITS_REFRESH_MS = 60_000;

function UsageBars({ nowMs }: { readonly nowMs: number }) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  const withProviders = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const [refreshing, setRefreshing] = useState(false);
  const pools = collectLimitPools(collectLimitAccounts(withProviders), nowMs);

  const refresh = (automatic: boolean) =>
    Promise.allSettled(
      Array.from(presentations, ([environmentId, presentation]) =>
        presentation.connection.phase === "connected" && presentation.serverConfig !== null
          ? refreshUsageLimits(
              environmentId,
              () =>
                refreshProviders({
                  environmentId,
                  input: { limitsOnly: true, fresh: !automatic },
                }),
              automatic,
            )
          : undefined,
      ),
    );
  const refreshAutomatically = useEffectEvent(() => void refresh(true));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- provider limits live on the server; an always-visible panel polls them, throttled by refreshUsageLimits
  useEffect(() => {
    refreshAutomatically();
    const timer = window.setInterval(refreshAutomatically, LIMITS_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <section className="flex flex-col gap-2 border-t px-3 pt-2 pb-3">
      <div className="flex items-center gap-1">
        <button
          type="button"
          className="cursor-pointer text-xs font-medium text-muted-foreground hover:text-foreground"
          onClick={() => void navigate({ to: "/usage" })}
        >
          <T>Usage left</T>
        </button>
        <span className="ms-auto flex">
          <Button
            variant="ghost-muted"
            size="icon-micro"
            aria-label={gt`Refresh usage limits`}
            disabled={refreshing}
            onClick={() => {
              setRefreshing(true);
              void refresh(false).finally(() => setRefreshing(false));
            }}
          >
            <RefreshIcon size="sm" refreshing={refreshing} />
          </Button>
        </span>
      </div>
      {pools.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          <T>No provider reports usage limits yet. Open Usage to connect one.</T>
        </p>
      ) : (
        pools.map((pool) => {
          const label = providerClients.get(pool.driver)?.label ?? String(pool.driver);
          const color = barColor(pool.driver);
          return (
            <div key={pool.driver} className="flex flex-col gap-1.5">
              <span className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                <ProviderInstanceIcon
                  driverKind={pool.driver}
                  displayName={label}
                  indicatorBackground="var(--sidebar)"
                  className="size-4"
                  iconClassName="size-3.5 text-foreground/80"
                />
                {label}
              </span>
              {displayLimitWindows(pool).map((window) => {
                const nextReset = window.resets
                  .filter((reset) => reset.at > nowMs)
                  .reduce<number | null>(
                    (soonest, reset) =>
                      soonest === null || reset.at < soonest ? reset.at : soonest,
                    null,
                  );
                const shown = usageLimitDisplayPercent(window.remainingPercent, showUsed);
                return (
                  <div key={`${window.kind}:${window.id}`} className="flex flex-col gap-0.5">
                    <span className="flex min-w-0 items-baseline gap-1 text-xs text-muted-foreground">
                      <span className="min-w-0 truncate">{window.label}</span>
                      <span className="ms-auto shrink-0 font-medium text-foreground tabular-nums">
                        {showUsed
                          ? gt`${{ used: shown }}% used`
                          : gt`${{ remaining: shown }}% left`}
                      </span>
                    </span>
                    <span className="block h-1.5 overflow-hidden rounded-full bg-muted">
                      <span
                        className="block h-full rounded-full"
                        style={{ width: `${shown}%`, backgroundColor: color }}
                      />
                    </span>
                    {nextReset !== null ? (
                      <span className="text-3xs text-muted-foreground tabular-nums">
                        {gt`Resets in ${{ duration: formatDuration(nextReset - nowMs, m) }}`}
                      </span>
                    ) : null}
                  </div>
                );
              })}
            </div>
          );
        })
      )}
    </section>
  );
}

function CollapsedAttentionRail({ onOpen }: { readonly onOpen: () => void }) {
  const gt = useGT();
  const groups = useAttentionGroups(useLogicalProjects());
  const total = groups.reduce((sum, group) => sum + group.items.length, 0);
  return (
    <aside
      data-attention-rail=""
      aria-label={gt`Waiting on you`}
      className="hidden w-10 shrink-0 flex-col items-center border-s bg-sidebar text-sidebar-foreground lg:flex"
    >
      <header className="drag-region flex h-(--workspace-topbar-height) shrink-0 items-center">
        <Button
          variant="ghost-muted"
          size="icon-xs"
          aria-label={gt`Show threads waiting on you (${{ count: total }})`}
          onClick={onOpen}
        >
          <BellIcon aria-hidden />
        </Button>
      </header>
      {total > 0 ? (
        <span className="rounded-full bg-warning px-1.5 font-medium text-3xs text-warning-foreground">
          {total}
        </span>
      ) : null}
    </aside>
  );
}

function RailSectionToggle(props: {
  readonly expanded: boolean;
  readonly onExpandedChange: (expanded: boolean) => void;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-expanded={props.expanded}
      onClick={() => props.onExpandedChange(!props.expanded)}
      className="flex h-7 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-1.5 text-start text-sm font-medium hover:bg-accent/60"
    >
      {props.children}
      <ChevronDownIcon
        aria-hidden
        className={cn(
          "size-3.5 shrink-0 text-muted-foreground transition-transform",
          !props.expanded && "-rotate-90",
        )}
      />
    </button>
  );
}

/** The rightmost column: the boards, threads waiting on the user, and provider usage left. */
export function AttentionRail({
  open,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const nowMs = Date.parse(`${useNowMinute()}:00.000Z`);
  const [boardsShown, setBoardsShown] = useLocalStorage(
    "l2code:rail-boards-shown",
    true,
    Schema.Boolean,
  );
  const [waitingShown, setWaitingShown] = useLocalStorage(
    "l2code:rail-waiting-shown",
    true,
    Schema.Boolean,
  );
  const [renamingBoard, setRenamingBoard] = useState<string | null>(null);
  const waiting = useAttentionGroups(useLogicalProjects()).reduce(
    (sum, group) => sum + group.items.length,
    0,
  );
  if (!open) return <CollapsedAttentionRail onOpen={() => onOpenChange(true)} />;
  return (
    <aside
      data-attention-rail=""
      aria-label={gt`Boards and waiting sessions`}
      className="hidden w-64 shrink-0 flex-col border-s bg-sidebar text-sidebar-foreground lg:flex"
    >
      <header className="drag-region flex h-(--workspace-topbar-height) shrink-0 items-center gap-1 px-1.5">
        <RailSectionToggle expanded={boardsShown} onExpandedChange={setBoardsShown}>
          <LayoutGridIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <T>Boards</T>
        </RailSectionToggle>
        <Button
          variant="ghost-muted"
          size="icon-xs"
          aria-label={gt`New board`}
          onClick={() => {
            setBoardsShown(true);
            setRenamingBoard(addBoard());
            void navigate({ to: "/board" });
          }}
        >
          <PlusIcon aria-hidden />
        </Button>
        <Button
          variant="ghost-muted"
          size="icon-xs"
          aria-label={gt`Hide this column`}
          onClick={() => onOpenChange(false)}
        >
          <PanelRightCloseIcon aria-hidden />
        </Button>
      </header>
      {boardsShown ? (
        <BoardList renamingId={renamingBoard} onRenamingIdChange={setRenamingBoard} />
      ) : null}
      <div className="flex shrink-0 border-t px-1.5 py-1">
        <RailSectionToggle expanded={waitingShown} onExpandedChange={setWaitingShown}>
          <BellIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <T>Waiting on you</T>
          {waiting > 0 ? (
            <span className="ms-auto rounded-full bg-warning px-1.5 font-medium text-3xs text-warning-foreground">
              {waiting}
            </span>
          ) : null}
        </RailSectionToggle>
      </div>
      <ScrollArea className="min-h-0 flex-1">
        {waitingShown ? <AttentionList nowMs={nowMs} /> : null}
      </ScrollArea>
      <UsageBars nowMs={nowMs} />
    </aside>
  );
}
