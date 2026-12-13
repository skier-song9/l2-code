import type { LogicalProject } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { EllipsisIcon, LayersIcon, PlusIcon } from "lucide-react";

import { cn } from "../../lib/utils";
import { textDirection } from "../../textDirection";
import {
  UNASSIGNED_SELECTION,
  useLogicalProjectActions,
  useLogicalProjectSelection,
  useLogicalProjects,
} from "../../logicalProjects/useLogicalProjects";
import { groupOfLogicalProject } from "../../logicalProjects/logicalProjects.logic";
import {
  markRailDropTarget,
  planRailDrop,
  RAIL_DROP_ATTRIBUTE,
  readDraftRailDrag,
} from "../../logicalProjects/railDrop";
import { DraftId, useComposerDraftStore } from "../../composerDraftStore";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useWaitingCounts } from "../../logicalProjects/waiting";
import { Button } from "../ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../ui/menu";
import { openLogicalProjectDialog } from "./LogicalProjectDialog";
import { TAG_DOT, UNTAGGED_DOT } from "./tagDot";

function RailRow(props: {
  readonly selected: boolean;
  readonly onSelect: () => void;
  readonly label: string;
  readonly dotClassName?: string;
  readonly waiting: number;
  readonly menu?: React.ReactNode;
  /** The id a dragged thread lands on here; All has none. */
  readonly dropId?: string;
  /** Moves the dragged unsent draft here; undefined when the drop would change nothing. */
  readonly draftDrop?: (draftId: string) => (() => void) | undefined;
}) {
  const gt = useGT();
  const draftDropHere = () => {
    const drag = readDraftRailDrag();
    return drag ? props.draftDrop?.(drag.draftId) : undefined;
  };
  const handleDragOver = (event: React.DragEvent<HTMLDivElement>) => {
    if (props.dropId === undefined || draftDropHere() === undefined) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    markRailDropTarget(event.currentTarget.ownerDocument, props.dropId);
  };
  const handleDragLeave = (event: React.DragEvent<HTMLDivElement>) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    markRailDropTarget(event.currentTarget.ownerDocument, null);
  };
  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    const apply = draftDropHere();
    markRailDropTarget(event.currentTarget.ownerDocument, null);
    if (apply === undefined) return;
    event.preventDefault();
    apply();
  };
  return (
    <div
      {...(props.dropId === undefined ? {} : { [RAIL_DROP_ATTRIBUTE]: props.dropId })}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={cn(
        "group/rail-row flex h-8 items-center rounded-md text-sm data-drop-over:bg-primary/15 data-drop-over:text-foreground data-drop-over:ring-1 data-drop-over:ring-primary data-drop-over:ring-inset",
        props.selected ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent/60",
      )}
    >
      <button
        type="button"
        aria-pressed={props.selected}
        onClick={props.onSelect}
        className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 px-2 text-start"
      >
        <span
          className={cn("size-2 shrink-0 rounded-full", props.dotClassName ?? "bg-transparent")}
        />
        <span className="min-w-0 truncate" dir={textDirection(props.label)}>
          {props.label}
        </span>
        {props.waiting > 0 ? (
          <span
            className="ms-auto shrink-0 rounded-full bg-warning px-1.5 font-medium text-3xs text-warning-foreground"
            aria-label={gt`${{ count: props.waiting }} waiting on you`}
          >
            {props.waiting}
          </span>
        ) : null}
      </button>
      {props.menu}
    </div>
  );
}

function ProjectMenu({
  project,
  others,
}: {
  project: LogicalProject;
  others: readonly LogicalProject[];
}) {
  const gt = useGT();
  const actions = useLogicalProjectActions();
  const [selection, setSelection] = useLogicalProjectSelection();
  return (
    <span className="me-1 flex shrink-0 opacity-0 focus-within:opacity-100 group-hover/rail-row:opacity-100 has-data-popup-open:opacity-100">
      <Menu>
        <MenuTrigger
          render={<Button variant="ghost-muted" size="icon-micro" />}
          aria-label={gt`Actions for ${{ name: project.name }}`}
        >
          <EllipsisIcon aria-hidden />
        </MenuTrigger>
        <MenuPopup align="start">
          <MenuItem
            onClick={() => openLogicalProjectDialog({ kind: "manage", projectId: project.id })}
          >
            <T>Manage project</T>
          </MenuItem>
          {others.length > 0 ? (
            <MenuSub>
              <MenuSubTrigger>
                <T>Merge into</T>
              </MenuSubTrigger>
              <MenuSubPopup>
                {others.map((other) => (
                  <MenuItem
                    key={other.id}
                    onClick={() => {
                      actions.merge(project.id, other.id);
                      if (selection === project.id) setSelection(other.id);
                    }}
                  >
                    <span className="truncate" dir={textDirection(other.name)}>
                      {other.name}
                    </span>
                  </MenuItem>
                ))}
              </MenuSubPopup>
            </MenuSub>
          ) : null}
          <MenuSeparator />
          <MenuItem
            variant="destructive"
            onClick={() => {
              actions.remove(project.id);
              if (selection === project.id) setSelection(null);
            }}
          >
            <T>Delete project</T>
          </MenuItem>
        </MenuPopup>
      </Menu>
    </span>
  );
}

/** The project column at the left edge of the main sidebar. */
export function ProjectRail() {
  const gt = useGT();
  const projects = useLogicalProjects();
  const [selection, setSelection] = useLogicalProjectSelection();
  const { counts, total } = useWaitingCounts(projects);
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const draftDropTo = (target: string) => (draftId: string) => {
    const store = useComposerDraftStore.getState();
    const session = store.draftThreadsByThreadKey[draftId];
    const plan = session && planRailDrop(session, target, projects, primaryEnvironmentId);
    if (!plan) return;
    const project = projects.find((candidate) => candidate.id === plan.targetId);
    return () =>
      store.setDraftThreadGroup(
        DraftId.make(draftId),
        project ? groupOfLogicalProject(project) : null,
      );
  };
  const current =
    selection === null ||
    selection === UNASSIGNED_SELECTION ||
    projects.some((p) => p.id === selection)
      ? selection
      : null;
  return (
    <nav
      aria-label={gt`Projects`}
      className="flex h-full w-36 shrink-0 flex-col gap-0.5 overflow-y-auto border-e px-1.5 pt-(--workspace-topbar-height) pb-2"
    >
      <div className="flex h-7 items-center justify-between ps-2 text-muted-foreground text-xs">
        <span className="flex items-center gap-1.5">
          <LayersIcon className="size-3.5" aria-hidden />
          <T>Projects</T>
        </span>
        <Button
          variant="ghost-muted"
          size="icon-micro"
          aria-label={gt`New project`}
          onClick={() => openLogicalProjectDialog({ kind: "create" })}
        >
          <PlusIcon aria-hidden />
        </Button>
      </div>
      <RailRow
        selected={current === null}
        onSelect={() => setSelection(null)}
        label={gt({ context: "every project" })`All`}
        waiting={total}
      />
      {projects.map((project) => (
        <RailRow
          key={project.id}
          selected={current === project.id}
          onSelect={() => setSelection(project.id)}
          label={project.name}
          dotClassName={project.tag ? TAG_DOT[project.tag] : UNTAGGED_DOT}
          waiting={counts.get(project.id) ?? 0}
          dropId={project.id}
          draftDrop={draftDropTo(project.id)}
          menu={
            <ProjectMenu project={project} others={projects.filter((p) => p.id !== project.id)} />
          }
        />
      ))}
      <RailRow
        selected={current === UNASSIGNED_SELECTION}
        onSelect={() => setSelection(UNASSIGNED_SELECTION)}
        label={gt`Unassigned`}
        waiting={counts.get(UNASSIGNED_SELECTION) ?? 0}
        dropId={UNASSIGNED_SELECTION}
        draftDrop={draftDropTo(UNASSIGNED_SELECTION)}
      />
    </nav>
  );
}
