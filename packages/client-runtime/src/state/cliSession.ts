import {
  type CliSession,
  type CliSessionStreamEvent,
  type OrchestrationV2RunStatus,
  RunId,
  type ThreadId,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Stream from "effect/Stream";
import type { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { subscribe } from "../rpc/client.ts";
import type { EnvironmentThreadShell } from "./models.ts";
import { createEnvironmentRpcCommand, createEnvironmentSubscriptionAtomFamily } from "./runtime.ts";

export type CliSessionsByThread = ReadonlyMap<ThreadId, CliSession>;

function applyCliSessionEvent(
  sessions: CliSessionsByThread,
  event: CliSessionStreamEvent,
): CliSessionsByThread {
  return event.type === "snapshot"
    ? new Map(event.sessions.map((session) => [session.threadId, session]))
    : new Map(sessions).set(event.session.threadId, event.session);
}

export function createCliSessionEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    sessions: createEnvironmentSubscriptionAtomFamily(runtime, {
      label: "environment-data:cli-sessions",
      subscribe: (_input: null) =>
        subscribe(WS_METHODS.cliSessionSubscribe, {}).pipe(
          Stream.scan((): CliSessionsByThread => new Map(), applyCliSessionEvent),
          // The scan seed is not an authoritative empty server snapshot.
          Stream.drop(1),
        ),
    }),
    create: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:cli-sessions:create",
      tag: WS_METHODS.cliSessionCreate,
    }),
    archiveOutput: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:cli-sessions:archive-output",
      tag: WS_METHODS.cliSessionArchiveOutput,
    }),
  };
}

const RUN_STATUS: Record<CliSession["activity"], OrchestrationV2RunStatus> = {
  idle: "completed",
  working: "running",
  approval: "waiting",
  input: "waiting",
  completed: "completed",
  interrupted: "interrupted",
  failed: "failed",
};

/**
 * A CLI session has no runs of its own, so its thread shows the turns the CLI reported in their
 * place. Every list, badge and notification then reads it like any other thread.
 */
export function withCliSession(
  shell: EnvironmentThreadShell,
  session: CliSession,
): EnvironmentThreadShell {
  if (session.turnStartedAt === null) return { ...shell, cliSession: session };
  const status = RUN_STATUS[session.activity];
  const active = session.turnEndedAt === null;
  const runId = RunId.make(`cli:${session.threadId}:${session.turnStartedAt}`);
  const changedAt = session.turnEndedAt ?? session.turnStartedAt;
  const updatedAt =
    Date.parse(changedAt) > Date.parse(shell.updatedAt) ? changedAt : shell.updatedAt;
  return {
    ...shell,
    cliSession: session,
    latestRun: {
      runId,
      status,
      requestedAt: session.turnStartedAt,
      startedAt: session.turnStartedAt,
      completedAt: session.turnEndedAt,
      assistantMessageId: null,
    },
    runtime: {
      status,
      activeRunId: active ? runId : null,
      activityStartedAt: active ? session.turnStartedAt : null,
      providerInstanceId: shell.providerInstanceId,
      providerName: null,
      lastError: null,
      updatedAt,
    },
    hasPendingApprovals: session.activity === "approval",
    hasPendingUserInput: session.activity === "input",
    pendingUserInputAt: session.activity === "input" ? session.turnStartedAt : null,
    latestUserMessageAt: session.turnStartedAt,
    updatedAt,
  };
}
