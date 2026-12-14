import {
  DEFAULT_SERVER_SETTINGS,
  logicalProjectIdOfThread,
  type EnvironmentId,
  type LogicalProject,
  type ProjectId,
} from "@t3tools/contracts";
import { applyServerSettingsPatch } from "@t3tools/shared/serverSettings";
import { describe, expect, it } from "vite-plus/test";

import {
  attentionKindOf,
  groupAttention,
  OTHER_MACHINES_BUCKET,
  UNASSIGNED_BUCKET,
} from "./attention.logic";

import {
  assignFolder,
  createLogicalProject,
  mergeLogicalProjects,
  sortLogicalProjectsByTag,
  splitLogicalProject,
} from "./logicalProjects.logic";
import { planRailDrop } from "./railDrop";

const folder = (id: string) => id as ProjectId;
const now = "2026-12-13T00:00:00.000Z";
const base = (): readonly LogicalProject[] =>
  createLogicalProject(createLogicalProject([], { id: "a", name: "A", tag: null, now }), {
    id: "b",
    name: "B",
    tag: "company",
    now,
  });
const owners = (list: readonly LogicalProject[], id: string) =>
  list.filter((project) => project.projectIds.includes(folder(id))).map((project) => project.id);

describe("logical projects", () => {
  it("keeps one owner per folder through assign, merge and split", () => {
    let list = assignFolder(base(), folder("f1"), "a");
    list = assignFolder(list, folder("f1"), "b");
    expect(owners(list, "f1")).toEqual(["b"]);
    list = assignFolder(list, folder("f2"), "a");
    list = mergeLogicalProjects(list, "a", "b");
    expect(list.map((project) => project.id)).toEqual(["b"]);
    expect(owners(list, "f2")).toEqual(["b"]);
    list = splitLogicalProject(list, "b", { id: "c", name: "C", tag: null, now }, [folder("f2")]);
    expect(owners(list, "f2")).toEqual(["c"]);
    expect(owners(list, "f1")).toEqual(["b"]);
  });

  it("puts a thread in its group's project before its folder's", () => {
    const list = assignFolder(base(), folder("f1"), "a");
    expect(logicalProjectIdOfThread({ projectId: "f1", group: { id: "b" } }, list)).toBe("b");
    expect(logicalProjectIdOfThread({ projectId: "f1", group: { id: "fork" } }, list)).toBe("a");
    expect(logicalProjectIdOfThread({ projectId: "f9", group: null }, list)).toBeNull();
  });

  it("replaces the stored list on patch", () => {
    const first = applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, { logicalProjects: base() });
    const next = applyServerSettingsPatch(first, {
      logicalProjects: base().filter((project) => project.id === "b"),
    });
    expect(next.logicalProjects.map((project) => project.id)).toEqual(["b"]);
  });
});

type AttentionInput = Parameters<typeof attentionKindOf>[0];
const shell = (overrides: Partial<AttentionInput>): AttentionInput =>
  ({
    archivedAt: null,
    settledOverride: null,
    snoozedUntil: null,
    snoozedAt: null,
    latestRun: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    pendingSubagentRequest: null,
    pendingGuestMessageCount: 0,
    runtime: null,
    blockedOnThreadWait: false,
    connectionPhase: undefined,
    remoteWorking: false,
    ...overrides,
  }) as AttentionInput;

describe("attention", () => {
  const clock = { now, lastVisitedAt: undefined };

  it("lists questions, approvals and unread runs, not threads the user put away", () => {
    expect(attentionKindOf(shell({ hasPendingApprovals: true }), clock)).toBe("approval");
    expect(attentionKindOf(shell({ hasPendingUserInput: true }), clock)).toBe("input");
    expect(
      attentionKindOf(shell({ hasPendingUserInput: true, settledOverride: "settled" }), clock),
    ).toBeNull();
    expect(
      attentionKindOf(shell({ hasPendingUserInput: true, archivedAt: now }), clock),
    ).toBeNull();
    expect(
      attentionKindOf(
        shell({
          hasPendingUserInput: true,
          snoozedAt: "2026-12-14T00:00:00.000Z",
          snoozedUntil: "2026-12-20T00:00:00.000Z",
          pendingUserInputAt: "2026-12-12T00:00:00.000Z",
        }),
        clock,
      ),
    ).toBeNull();
    const finished = shell({
      latestRun: { status: "completed", completedAt: "2026-12-12T12:00:00.000Z" },
    } as Partial<AttentionInput>);
    expect(attentionKindOf(finished, { now, lastVisitedAt: "2026-12-12T11:00:00.000Z" })).toBe(
      "done",
    );
    expect(
      attentionKindOf(finished, { now, lastVisitedAt: "2026-12-12T13:00:00.000Z" }),
    ).toBeNull();
  });

  it("groups by project in rail order, then unassigned, then other machines", () => {
    const list = assignFolder(base(), folder("f1"), "b");
    const thread = (id: string, projectId: string, environmentId = "local", updatedAt = now) => ({
      id,
      projectId: folder(projectId),
      environmentId: environmentId as EnvironmentId,
      updatedAt,
      group: null,
    });
    const groups = groupAttention({
      threads: [
        thread("loose", "f9"),
        thread("old", "f1", "local", "2026-12-01T00:00:00.000Z"),
        thread("remote", "f1", "remote"),
        thread("new", "f1"),
        thread("quiet", "f1"),
      ],
      projects: list,
      primaryEnvironmentId: "local" as EnvironmentId,
      kindOf: (candidate) => (candidate.id === "quiet" ? null : "input"),
    });
    expect(groups.map((group) => group.key)).toEqual([
      "b",
      UNASSIGNED_BUCKET,
      OTHER_MACHINES_BUCKET,
    ]);
    expect(groups[0]?.items.map((item) => item.thread.id)).toEqual(["new", "old"]);
  });

  it("plans a rail drop only when it moves the thread", () => {
    const list = assignFolder(base(), folder("owned"), "a");
    const thread = (projectId: string, group: string | null, environmentId = "local") => ({
      environmentId,
      projectId,
      group: group === null ? null : { id: group },
    });
    expect(planRailDrop(thread("loose", null), "b", list, "local")).toEqual({ targetId: "b" });
    expect(planRailDrop(thread("owned", null), "a", list, "local")).toBeUndefined();
    expect(planRailDrop(thread("loose", "b"), UNASSIGNED_BUCKET, list, "local")).toEqual({
      targetId: null,
    });
    // Leaving the group would land it back in its folder's project.
    expect(planRailDrop(thread("owned", "b"), UNASSIGNED_BUCKET, list, "local")).toBeUndefined();
    expect(planRailDrop(thread("loose", null, "remote"), "b", list, "local")).toBeUndefined();
    expect(planRailDrop(thread("loose", null), "gone", list, "local")).toBeUndefined();
  });
});

describe("sortLogicalProjectsByTag", () => {
  const make = (id: string, tag: LogicalProject["tag"]): LogicalProject => ({
    id,
    name: id,
    tag,
    notes: "",
    projectIds: [],
    createdAt: "2026-12-14T00:00:00.000Z",
  });

  it("orders company, personal, school, then untagged, keeping creation order inside each", () => {
    const sorted = sortLogicalProjectsByTag([
      make("pilgi", "personal"),
      make("rhema", "company"),
      make("dl", "school"),
      make("loose", null),
      make("flow", "company"),
      make("gov", "company"),
    ]);
    expect(sorted.map((project) => project.id)).toEqual([
      "rhema",
      "flow",
      "gov",
      "pilgi",
      "dl",
      "loose",
    ]);
  });
});
