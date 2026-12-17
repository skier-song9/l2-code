import * as Schema from "effect/Schema";

import { GitRefName, ProjectId, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ThreadGroup } from "./orchestrationV2.ts";

/** The terminal of a CLI session's thread that runs the agent's CLI instead of a shell. */
export const CLI_SESSION_TERMINAL_ID = "cli-session";

/** Whose terminal UI the session is. */
export const CliSessionAgent = Schema.Literals(["claude", "codex"]);
export type CliSessionAgent = typeof CliSessionAgent.Type;

/** What the CLI last reported. `idle` has had no turn in this conversation yet. */
export const CliSessionActivity = Schema.Literals([
  "idle",
  "working",
  "approval",
  "input",
  "completed",
  "interrupted",
  "failed",
]);
export type CliSessionActivity = typeof CliSessionActivity.Type;

export const CliSession = Schema.Struct({
  threadId: ThreadId,
  agent: CliSessionAgent,
  activity: CliSessionActivity,
  /** When the latest turn started; it identifies the turn. */
  turnStartedAt: Schema.NullOr(Schema.String),
  turnEndedAt: Schema.NullOr(Schema.String),
});
export type CliSession = typeof CliSession.Type;

export const CliSessionStreamEvent = Schema.Union([
  Schema.Struct({ type: Schema.Literal("snapshot"), sessions: Schema.Array(CliSession) }),
  Schema.Struct({ type: Schema.Literal("updated"), session: CliSession }),
]);
export type CliSessionStreamEvent = typeof CliSessionStreamEvent.Type;

export const CliSessionCreateInput = Schema.Struct({
  threadId: ThreadId,
  projectId: ProjectId,
  agent: CliSessionAgent,
  title: TrimmedNonEmptyString,
  branch: Schema.NullOr(GitRefName),
  worktreePath: Schema.NullOr(TrimmedNonEmptyString),
  group: Schema.optional(ThreadGroup),
});
export type CliSessionCreateInput = typeof CliSessionCreateInput.Type;

export class CliSessionCreateError extends Schema.TaggedError<CliSessionCreateError>()(
  "CliSessionCreateError",
  { threadId: ThreadId, cause: Schema.Defect() },
) {
  override get message(): string {
    return "Could not start the session.";
  }
}

/** A file the session made or named in a temporary folder, which the system clears after a while. */
export const CliSessionOutput = Schema.Struct({
  path: Schema.String,
  sizeBytes: Schema.Number,
  modifiedAt: Schema.NullOr(Schema.String),
  /** False once the file is gone from where the session left it. */
  exists: Schema.Boolean,
  /** The app's own copy, kept after the original is cleared. */
  archivedPath: Schema.NullOr(Schema.String),
});
export type CliSessionOutput = typeof CliSessionOutput.Type;

export const CliSessionOutputsInput = Schema.Struct({ threadId: ThreadId });
export type CliSessionOutputsInput = typeof CliSessionOutputsInput.Type;

export const CliSessionOutputsResult = Schema.Struct({ outputs: Schema.Array(CliSessionOutput) });
export type CliSessionOutputsResult = typeof CliSessionOutputsResult.Type;

export const CliSessionArchiveOutputInput = Schema.Struct({
  threadId: ThreadId,
  path: Schema.String,
});
export type CliSessionArchiveOutputInput = typeof CliSessionArchiveOutputInput.Type;

export class CliSessionOutputError extends Schema.TaggedError<CliSessionOutputError>()(
  "CliSessionOutputError",
  { threadId: ThreadId, path: Schema.NullOr(Schema.String), cause: Schema.Defect() },
) {
  override get message(): string {
    return this.path === null ? "Could not list the session's files." : "Could not keep the file.";
  }
}
