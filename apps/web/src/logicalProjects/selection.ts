import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import { readLocalStorageValue } from "../hooks/useLocalStorage";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readPrimaryEnvironmentId } from "../state/environments";
import { primaryServerSettingsAtom } from "../state/server";
import { groupOfLogicalProject } from "./logicalProjects.logic";

export const UNASSIGNED_SELECTION = "__unassigned__";
export const SELECTION_KEY = "t3code:logical-project-selection";
export const SelectionSchema = Schema.NullOr(Schema.String);

/**
 * The group a new thread in this folder starts in, so it stays in the selected logical project.
 * Undefined when nothing is selected or the folder already belongs to that project.
 */
export function readSelectedProjectGroupFor(projectRef: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
}) {
  const selection = readLocalStorageValue(SELECTION_KEY, null, SelectionSchema);
  const project = appAtomRegistry
    .get(primaryServerSettingsAtom)
    .logicalProjects.find((candidate) => candidate.id === selection);
  if (project === undefined || projectRef.environmentId !== readPrimaryEnvironmentId()) return;
  if (project.projectIds.includes(projectRef.projectId)) return;
  return groupOfLogicalProject(project);
}
