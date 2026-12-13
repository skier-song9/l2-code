import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { IsoDateTime, ProjectId, TrimmedNonEmptyString } from "./baseSchemas.ts";

/**
 * A logical project groups sub-projects: whole folders (T3 projects) and single threads.
 * Its id is the thread group id its threads carry, so agents and thread lists that already
 * read thread groups see the same membership. One level only; a sub-project has one owner.
 */
export const LogicalProjectId = TrimmedNonEmptyString.check(
  Schema.isMaxLength(64),
  Schema.isPattern(/^[a-zA-Z0-9_-]+$/),
);
export type LogicalProjectId = typeof LogicalProjectId.Type;

export const LogicalProjectName = TrimmedNonEmptyString.check(
  Schema.isMaxLength(80),
  Schema.isPattern(/^[^\p{Cc}]+$/u),
);

export const LogicalProjectTag = Schema.Literals(["company", "personal", "school"]);
export type LogicalProjectTag = typeof LogicalProjectTag.Type;

export const LogicalProject = Schema.Struct({
  id: LogicalProjectId,
  name: LogicalProjectName,
  tag: Schema.NullOr(LogicalProjectTag).pipe(Schema.withDecodingDefault(Effect.succeed(null))),
  notes: Schema.String.check(Schema.isMaxLength(8000)).pipe(
    Schema.withDecodingDefault(Effect.succeed("")),
  ),
  /** Folder sub-projects. Their threads belong here unless a thread names another project. */
  projectIds: Schema.Array(ProjectId).pipe(Schema.withDecodingDefault(Effect.succeed([]))),
  createdAt: IsoDateTime,
});
export type LogicalProject = typeof LogicalProject.Type;

export const LogicalProjects = Schema.Array(LogicalProject);
export type LogicalProjects = typeof LogicalProjects.Type;

/**
 * The logical project a thread belongs to: the one its thread group names, else the one that
 * holds its folder, else none. A group that is not a logical project (an automatic fork group)
 * falls through to the folder.
 */
export function logicalProjectIdOfThread(
  thread: {
    readonly projectId: string;
    readonly group?: { readonly id: string } | null | undefined;
  },
  projects: ReadonlyArray<Pick<LogicalProject, "id" | "projectIds">>,
): LogicalProjectId | null {
  const groupId = thread.group?.id;
  if (groupId !== undefined && projects.some((project) => project.id === groupId)) {
    return groupId;
  }
  return (
    projects.find((project) => project.projectIds.some((id) => id === thread.projectId))?.id ?? null
  );
}

/** The logical project that holds a folder, if any. */
export function logicalProjectIdOfFolder(
  projectId: string,
  projects: ReadonlyArray<Pick<LogicalProject, "id" | "projectIds">>,
): LogicalProjectId | null {
  return projects.find((project) => project.projectIds.some((id) => id === projectId))?.id ?? null;
}
