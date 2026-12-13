import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
} from "@t3tools/client-runtime/state/thread-status";
import {
  logicalProjectIdOfThread,
  type EnvironmentId,
  type LogicalProject,
} from "@t3tools/contracts";

/** Why a thread waits on the user. "done" is a finished run the user has not opened yet. */
export type AttentionKind = "approval" | "input" | "request" | "limited" | "failed" | "done";

const STATUS_KINDS = new Set<string>(["approval", "input", "request", "limited", "failed"]);

/** Bucket for threads outside every logical project, and for threads of other machines. */
export const UNASSIGNED_BUCKET = "__unassigned__";
export const OTHER_MACHINES_BUCKET = "__other_machines__";

type AttentionThread = Pick<
  EnvironmentThreadShell,
  | "archivedAt"
  | "settledOverride"
  | "snoozedUntil"
  | "latestRun"
  | "hasPendingApprovals"
  | "hasPendingUserInput"
  | "pendingSubagentRequest"
  | "pendingGuestMessageCount"
  | "runtime"
  | "blockedOnThreadWait"
  | "connectionPhase"
  | "remoteWorking"
> &
  Parameters<typeof effectiveSnoozed>[0];

/**
 * Archived, settled and snoozed threads never ask for attention: the user already put them away.
 * `lastVisitedAt` must be the resolved visit time the thread list uses, or "done" disagrees with it.
 */
export function attentionKindOf(
  thread: AttentionThread,
  options: { readonly lastVisitedAt: string | undefined; readonly now: string },
): AttentionKind | null {
  if (thread.archivedAt != null) return null;
  if (thread.settledOverride === "settled") return null;
  if (effectiveSnoozed(thread, { now: options.now })) return null;
  const visited = { ...thread, lastVisitedAt: options.lastVisitedAt };
  const status = resolveThreadListRowStatus(visited);
  if (STATUS_KINDS.has(status)) return status as AttentionKind;
  return hasUnseenCompletion(visited) ? "done" : null;
}

export interface AttentionItem<T> {
  readonly thread: T;
  readonly kind: AttentionKind;
}

export interface AttentionGroup<T> {
  /** A logical project id, UNASSIGNED_BUCKET or OTHER_MACHINES_BUCKET. */
  readonly key: string;
  readonly project: LogicalProject | null;
  readonly items: readonly AttentionItem<T>[];
}

const updatedAtMs = (thread: { readonly updatedAt: string }) => {
  const ms = Date.parse(thread.updatedAt);
  return Number.isNaN(ms) ? 0 : ms;
};

/**
 * Groups threads that wait on the user by logical project, in the rail's project order, then
 * unassigned, then other machines. Newest first inside a group; empty groups are left out.
 */
export function groupAttention<
  T extends {
    readonly environmentId: EnvironmentId;
    readonly projectId: EnvironmentThreadShell["projectId"];
    readonly group?: { readonly id: string } | null | undefined;
    readonly updatedAt: string;
  },
>(input: {
  readonly threads: readonly T[];
  readonly projects: readonly LogicalProject[];
  readonly primaryEnvironmentId: EnvironmentId | null;
  readonly kindOf: (thread: T) => AttentionKind | null;
}): readonly AttentionGroup<T>[] {
  const buckets = new Map<string, AttentionItem<T>[]>();
  for (const thread of input.threads) {
    const kind = input.kindOf(thread);
    if (kind === null) continue;
    const key =
      thread.environmentId !== input.primaryEnvironmentId
        ? OTHER_MACHINES_BUCKET
        : (logicalProjectIdOfThread(thread, input.projects) ?? UNASSIGNED_BUCKET);
    const bucket = buckets.get(key);
    if (bucket) bucket.push({ thread, kind });
    else buckets.set(key, [{ thread, kind }]);
  }
  const order: { key: string; project: LogicalProject | null }[] = [
    ...input.projects.map((project) => ({ key: String(project.id), project })),
    { key: UNASSIGNED_BUCKET, project: null },
    { key: OTHER_MACHINES_BUCKET, project: null },
  ];
  return order.flatMap(({ key, project }) => {
    const items = buckets.get(key);
    if (!items || items.length === 0) return [];
    items.sort((left, right) => updatedAtMs(right.thread) - updatedAtMs(left.thread));
    return [{ key, project, items }];
  });
}
