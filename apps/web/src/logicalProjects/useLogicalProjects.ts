import {
  logicalProjectIdOfThread,
  type LogicalProject,
  type LogicalProjectTag,
  type EnvironmentId,
  type ProjectId,
} from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

import { useSetThreadGroups } from "../components/ThreadGroupDialog";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { usePrimarySettings, useUpdatePrimarySettings } from "../hooks/useSettings";
import { randomUUID } from "../lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readThreadShells, useProjects } from "../state/entities";
import { usePrimaryEnvironmentId } from "../state/environments";
import { primaryServerSettingsAtom } from "../state/server";
import { SELECTION_KEY, SelectionSchema, UNASSIGNED_SELECTION } from "./selection";
import {
  assignFolder,
  createLogicalProject,
  groupOfLogicalProject,
  mergeLogicalProjects,
  removeLogicalProject,
  sortLogicalProjectsByTag,
  splitLogicalProject,
  updateLogicalProject,
} from "./logicalProjects.logic";

export { UNASSIGNED_SELECTION } from "./selection";

const EMPTY: readonly LogicalProject[] = [];

/** Logical projects in display order: company, personal, school, then untagged. */
export function useLogicalProjects(): readonly LogicalProject[] {
  const stored = usePrimarySettings((settings) => settings.logicalProjects) ?? EMPTY;
  return sortLogicalProjectsByTag(stored);
}

/** Null shows everything; UNASSIGNED_SELECTION shows sub-projects outside every project. */
export function useLogicalProjectSelection() {
  return useLocalStorage<string | null, string | null>(SELECTION_KEY, null, SelectionSchema);
}

interface ProjectMember {
  readonly environmentId: string;
  readonly projectId: string;
  readonly group?: { readonly id: string } | null | undefined;
}

/**
 * Whether a thread or draft belongs to the selected logical project; null when the selection
 * shows everything. Items of other machines show only under "all".
 */
export function useLogicalProjectMembership(): ((item: ProjectMember) => boolean) | null {
  const [selection] = useLogicalProjectSelection();
  const projects = useLogicalProjects();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const known =
    selection === null || selection === UNASSIGNED_SELECTION
      ? true
      : projects.some((project) => project.id === selection);
  if (selection === null || !known) return null;
  return (item) => {
    if (item.environmentId !== primaryEnvironmentId) return false;
    const owner = logicalProjectIdOfThread(item, projects);
    return selection === UNASSIGNED_SELECTION ? owner === null : owner === selection;
  };
}

/** Threads of the selected logical project. */
export function useLogicalProjectThreadFilter<T extends EnvironmentThreadShell>(
  threads: ReadonlyArray<T>,
): ReadonlyArray<T> {
  const belongs = useLogicalProjectMembership();
  return belongs === null ? threads : threads.filter(belongs);
}

/**
 * Folders of the selected logical project, for lists the server pages by folder (older settled
 * threads). Null when nothing is selected. Threads that joined only by group are not covered.
 */
export function useLogicalProjectFolderRefs(): ReadonlyArray<{
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
}> | null {
  const [selection] = useLogicalProjectSelection();
  const projects = useLogicalProjects();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const folders = useProjects();
  if (selection === null || primaryEnvironmentId === null) return null;
  const owned = new Set(projects.flatMap((project) => project.projectIds.map(String)));
  const selected = projects.find((project) => project.id === selection);
  if (selection !== UNASSIGNED_SELECTION && !selected) return null;
  return folders
    .filter(
      (folder) =>
        folder.environmentId === primaryEnvironmentId &&
        (selected ? selected.projectIds.includes(folder.id) : !owned.has(String(folder.id))),
    )
    .map((folder) => ({ environmentId: primaryEnvironmentId, projectId: folder.id }));
}

// Settings writes are not optimistic, so a second action before the echo would read the old
// list and drop the first. The latest unsaved list wins until the server answers.
let pending: { readonly list: readonly LogicalProject[]; readonly seq: number } | null = null;
let pendingSeq = 0;
const readProjects = () =>
  pending?.list ?? appAtomRegistry.get(primaryServerSettingsAtom).logicalProjects;

export function useLogicalProjectActions() {
  const updateSettings = useUpdatePrimarySettings();
  const setThreadGroups = useSetThreadGroups();
  const primaryEnvironmentId = usePrimaryEnvironmentId();

  // Group writes are refused until the server has Thread groups on, so they wait for the save.
  const save = (next: readonly LogicalProject[]) => {
    const seq = ++pendingSeq;
    pending = { list: next, seq };
    const settle = (saved: boolean) => {
      if (pending?.seq === seq) pending = null;
      return saved;
    };
    return new Promise<boolean>((resolve) =>
      updateSettings(
        { logicalProjects: [...next], threadGroupsEnabled: true },
        { onSaved: () => resolve(settle(true)), onFailed: () => resolve(settle(false)) },
      ),
    );
  };

  const threadsInGroup = (groupId: string) =>
    readThreadShells().filter(
      (thread) => thread.environmentId === primaryEnvironmentId && thread.group?.id === groupId,
    );

  const regroup = (threads: readonly EnvironmentThreadShell[], target: LogicalProject | null) =>
    setThreadGroups(
      threads.map((thread) => ({
        thread,
        group: target === null ? null : groupOfLogicalProject(target),
      })),
    );

  const create = (name: string, tag: LogicalProjectTag | null) => {
    const id = randomUUID();
    void save(
      createLogicalProject(readProjects(), { id, name, tag, now: new Date().toISOString() }),
    );
    return id;
  };

  const update = (id: string, change: Partial<Pick<LogicalProject, "name" | "tag" | "notes">>) => {
    const before = readProjects().find((project) => project.id === id);
    const next = updateLogicalProject(readProjects(), id, change);
    const renamed = next.find((project) => project.id === id);
    const nameChanged = renamed !== undefined && renamed.name !== before?.name;
    void save(next).then((saved) => {
      if (saved && nameChanged) void regroup(threadsInGroup(id), renamed);
    });
  };

  /** Its threads leave the group; folders and threads become unassigned. */
  const remove = (id: string) => {
    const members = threadsInGroup(id);
    void save(removeLogicalProject(readProjects(), id)).then((saved) => {
      if (saved) void regroup(members, null);
    });
  };

  const moveFolder = (folderId: ProjectId, targetId: string | null) =>
    void save(assignFolder(readProjects(), folderId, targetId));

  /** Null takes the thread out of its project group, so it follows its folder again. */
  const moveThread = (thread: EnvironmentThreadShell, targetId: string | null) => {
    const target = readProjects().find((project) => project.id === targetId) ?? null;
    void regroup([thread], target);
  };

  const merge = (fromId: string, intoId: string) => {
    const into = readProjects().find((project) => project.id === intoId);
    if (!into) return;
    const members = threadsInGroup(fromId);
    void save(mergeLogicalProjects(readProjects(), fromId, intoId)).then((saved) => {
      if (saved) void regroup(members, into);
    });
  };

  const split = (
    fromId: string,
    input: { readonly name: string; readonly tag: LogicalProjectTag | null },
    folderIds: readonly ProjectId[],
    threads: readonly EnvironmentThreadShell[],
  ) => {
    const id = randomUUID();
    const next = splitLogicalProject(
      readProjects(),
      fromId,
      { id, name: input.name, tag: input.tag, now: new Date().toISOString() },
      folderIds,
    );
    const created = next.find((project) => project.id === id);
    void save(next).then((saved) => {
      if (saved && created && threads.length > 0) void regroup(threads, created);
    });
    return id;
  };

  return { create, update, remove, moveFolder, moveThread, merge, split };
}
