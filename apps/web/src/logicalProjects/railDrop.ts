import { logicalProjectIdOfThread, type LogicalProject } from "@t3tools/contracts";

import { UNASSIGNED_BUCKET } from "./attention.logic";

/** Set on each project rail row a thread can be dropped on: its project id, or the unassigned id. */
export const RAIL_DROP_ATTRIBUTE = "data-logical-project-drop";
/** Set on the rail row under a dragged thread while the drop there would move it. */
export const RAIL_DROP_OVER_ATTRIBUTE = "data-drop-over";

export interface DroppedThread {
  readonly environmentId: string;
  readonly projectId: string;
  readonly group?: { readonly id: string } | null | undefined;
}

/**
 * What dropping `thread` on the rail row `target` does: `{ targetId }` with the project to join,
 * or null to leave its project group. Returns undefined when the drop changes nothing or cannot
 * work: a thread of another machine, the project it is already in, or Unassigned for a thread
 * whose folder belongs to a project, since leaving the group would put it back in that project.
 */
export function planRailDrop(
  thread: DroppedThread,
  target: string,
  projects: ReadonlyArray<Pick<LogicalProject, "id" | "projectIds">>,
  primaryEnvironmentId: string | null,
): { readonly targetId: string | null } | undefined {
  if (primaryEnvironmentId === null || thread.environmentId !== primaryEnvironmentId) return;
  const current = logicalProjectIdOfThread(thread, projects);
  if (target === UNASSIGNED_BUCKET) {
    if (current === null) return;
    const folderOwner = logicalProjectIdOfThread({ ...thread, group: null }, projects);
    return folderOwner === null ? { targetId: null } : undefined;
  }
  if (target === current || !projects.some((project) => project.id === target)) return;
  return { targetId: target };
}

/** The rail row under a point, as its drop id, or null. */
export function railDropTargetAt(doc: Document, x: number, y: number): string | null {
  return (
    doc
      .elementFromPoint(x, y)
      ?.closest(`[${RAIL_DROP_ATTRIBUTE}]`)
      ?.getAttribute(RAIL_DROP_ATTRIBUTE) ?? null
  );
}

/** Marks the row a drop would land on, and clears the mark everywhere else. */
export function markRailDropTarget(doc: Document, target: string | null) {
  for (const row of doc.querySelectorAll(`[${RAIL_DROP_OVER_ATTRIBUTE}]`)) {
    if (row.getAttribute(RAIL_DROP_ATTRIBUTE) !== target) {
      row.removeAttribute(RAIL_DROP_OVER_ATTRIBUTE);
    }
  }
  if (target === null) return;
  for (const row of doc.querySelectorAll(`[${RAIL_DROP_ATTRIBUTE}]`)) {
    if (row.getAttribute(RAIL_DROP_ATTRIBUTE) === target) {
      row.setAttribute(RAIL_DROP_OVER_ATTRIBUTE, "");
    }
  }
}

/** The unsent draft being dragged with native drag and drop, read by the rail rows it crosses. */
let draggedDraft: { readonly draftId: string; readonly item: DroppedThread } | null = null;
export const startDraftRailDrag = (draft: NonNullable<typeof draggedDraft>) => {
  draggedDraft = draft;
};
export const endDraftRailDrag = () => {
  draggedDraft = null;
};
export const readDraftRailDrag = () => draggedDraft;
