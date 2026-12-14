import type { LogicalProject, LogicalProjectTag, ProjectId, ThreadGroup } from "@t3tools/contracts";

type List = readonly LogicalProject[];

export interface NewLogicalProject {
  readonly id: string;
  readonly name: string;
  readonly tag: LogicalProjectTag | null;
  readonly now: string;
}

const TAG_RANK: Record<LogicalProjectTag, number> = { company: 0, personal: 1, school: 2 };

/** Display order: company, personal, school, then untagged; creation order inside each. */
export function sortLogicalProjectsByTag(list: List): List {
  const rank = (project: LogicalProject) => (project.tag === null ? 3 : TAG_RANK[project.tag]);
  return list
    .map((project, index) => ({ project, index }))
    .toSorted((left, right) => rank(left.project) - rank(right.project) || left.index - right.index)
    .map(({ project }) => project);
}

export const groupOfLogicalProject = (
  project: Pick<LogicalProject, "id" | "name">,
): ThreadGroup => ({
  id: project.id,
  name: project.name,
});

export function createLogicalProject(list: List, input: NewLogicalProject): List {
  return [
    ...list,
    {
      id: input.id,
      name: input.name.trim(),
      tag: input.tag,
      notes: "",
      projectIds: [],
      createdAt: input.now,
    },
  ];
}

export function updateLogicalProject(
  list: List,
  id: string,
  change: Partial<Pick<LogicalProject, "name" | "tag" | "notes">>,
): List {
  return list.map((project) =>
    project.id === id
      ? {
          ...project,
          ...change,
          ...(change.name === undefined ? {} : { name: change.name.trim() }),
        }
      : project,
  );
}

export function removeLogicalProject(list: List, id: string): List {
  return list.filter((project) => project.id !== id);
}

/** Moves a folder to `targetId`, or out of every project when null. A folder has one owner. */
export function assignFolder(list: List, folderId: ProjectId, targetId: string | null): List {
  return list.map((project) => {
    const without = project.projectIds.filter((id) => id !== folderId);
    return project.id === targetId
      ? { ...project, projectIds: [...without, folderId] }
      : without.length === project.projectIds.length
        ? project
        : { ...project, projectIds: without };
  });
}

/** Folders of `fromId` join `intoId`; `fromId` is gone. Notes are kept under a header. */
export function mergeLogicalProjects(list: List, fromId: string, intoId: string): List {
  const from = list.find((project) => project.id === fromId);
  if (!from || fromId === intoId || !list.some((project) => project.id === intoId)) return list;
  return list.flatMap((project) => {
    if (project.id === fromId) return [];
    if (project.id !== intoId) return [project];
    const notes = from.notes.trim()
      ? [project.notes.trim(), `[${from.name}]\n${from.notes.trim()}`].filter(Boolean).join("\n\n")
      : project.notes;
    return [
      {
        ...project,
        notes,
        projectIds: [
          ...project.projectIds,
          ...from.projectIds.filter((id) => !project.projectIds.includes(id)),
        ],
      },
    ];
  });
}

/** A new project taking `folderIds` from `fromId`. Threads move separately, by group. */
export function splitLogicalProject(
  list: List,
  fromId: string,
  input: NewLogicalProject,
  folderIds: readonly ProjectId[],
): List {
  const moved = new Set<string>(folderIds);
  const created = createLogicalProject(list, input);
  return created.map((project) =>
    project.id === fromId
      ? { ...project, projectIds: project.projectIds.filter((id) => !moved.has(id)) }
      : project.id === input.id
        ? { ...project, projectIds: [...folderIds] }
        : project,
  );
}
