import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { filterVisibleThreadListThreads } from "@t3tools/client-runtime/state/thread-list";
import type { LogicalProject } from "@t3tools/contracts";

import { resolveThreadLastVisitedAt } from "../components/Sidebar.logic";
import { useNowMinute } from "../hooks/useNowMinute";
import { useDelegatedUnderParent, useQuietThreadShells } from "../state/entities";
import { usePrimaryEnvironmentId } from "../state/environments";
import { useUiStateStore } from "../uiStateStore";
import { attentionKindOf, groupAttention, UNASSIGNED_BUCKET } from "./attention.logic";
import { UNASSIGNED_SELECTION } from "./useLogicalProjects";

/** Every thread that waits on the user, by logical project. Ignores the rail selection. */
export function useAttentionGroups(projects: readonly LogicalProject[]) {
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  // The tick is a UTC ISO string cut to the minute.
  const now = `${useNowMinute()}:00.000Z`;
  const localLastVisited = useUiStateStore((state) => state.threadLastVisitedAtById);
  const threads = filterVisibleThreadListThreads(useQuietThreadShells(), {
    delegatedUnderParent: useDelegatedUnderParent(),
  });
  return groupAttention({
    threads,
    projects,
    primaryEnvironmentId,
    kindOf: (thread) =>
      attentionKindOf(thread, {
        now,
        lastVisitedAt: resolveThreadLastVisitedAt(
          thread.lastVisitedAt,
          localLastVisited[scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))],
        ),
      }),
  });
}

/** Rail badges: the same threads the attention column lists, counted per project. */
export function useWaitingCounts(projects: readonly LogicalProject[]) {
  const groups = useAttentionGroups(projects);
  const counts = new Map<string, number>();
  let total = 0;
  for (const group of groups) {
    total += group.items.length;
    const key = group.key === UNASSIGNED_BUCKET ? UNASSIGNED_SELECTION : group.key;
    counts.set(key, group.items.length);
  }
  return { counts, total };
}
