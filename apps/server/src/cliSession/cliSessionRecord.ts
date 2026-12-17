import { CliSessionActivity, CliSessionAgent, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const nullByDefault = Schema.NullOr(Schema.String).pipe(
  Schema.withDecodingDefault(Effect.succeed(null)),
);

const emptyByDefault = <S extends Schema.Top>(item: S) =>
  Schema.Array(item).pipe(Schema.withDecodingDefault(Effect.succeed([])));

export const CliSessionRecord = Schema.Struct({
  threadId: ThreadId,
  agent: CliSessionAgent.pipe(Schema.withDecodingDefault(Effect.succeed("claude" as const))),
  /**
   * The CLI's own conversation. `/clear` in Claude and `/new` in Codex move the session to another
   * one. Codex picks the id itself, so it is null until Codex has saved the conversation.
   */
  sessionId: Schema.NullOr(Schema.String),
  /** Null until the CLI has reported the conversation. */
  transcriptPath: Schema.NullOr(Schema.String),
  activity: CliSessionActivity,
  turnStartedAt: Schema.NullOr(Schema.String),
  turnEndedAt: Schema.NullOr(Schema.String),
  /** The agent whose request is open: a subagent's id, or null for the main conversation. */
  askedBy: Schema.NullOr(Schema.String),
  /** The session's name as the CLI last reported it. */
  name: nullByDefault,
  /** The thread's title as last matched with the name; any other title is a rename by the user. */
  title: nullByDefault,
  /** A title the CLI has not taken as its name yet. */
  wantedName: nullByDefault,
  /** Claude's temporary folders for this session, one per start. */
  scratchpadDirs: emptyByDefault(Schema.String),
  /** Files of the session copied into the app's data, by where they were made. */
  archived: emptyByDefault(Schema.Struct({ from: Schema.String, to: Schema.String })),
});
export type CliSessionRecord = typeof CliSessionRecord.Type;

/** Saved sessions, and the only way to change one: the change is stored and sent to clients. */
export interface CliSessionStore {
  readonly all: () => ReadonlyArray<CliSessionRecord>;
  readonly get: (threadId: string) => CliSessionRecord | undefined;
  readonly update: (
    threadId: string,
    change: (record: CliSessionRecord) => CliSessionRecord,
  ) => Effect.Effect<void>;
}

export interface CliSessionLaunch {
  /** Tried in order until one exists. */
  readonly candidates: ReadonlyArray<{ readonly shell: string; readonly args: string[] }>;
  readonly env: Readonly<Record<string, string>>;
  readonly unsetEnv: ReadonlyArray<string>;
}

export const isActive = (activity: CliSessionActivity) =>
  activity === "working" || activity === "approval" || activity === "input";

export const ended = (
  record: CliSessionRecord,
  activity: "completed" | "failed" | "interrupted",
  at: string,
): CliSessionRecord => ({
  ...record,
  activity,
  askedBy: null,
  turnStartedAt: record.turnStartedAt ?? at,
  turnEndedAt: at,
});

export const started = (record: CliSessionRecord, at: string): CliSessionRecord => ({
  ...record,
  activity: "working",
  askedBy: null,
  turnStartedAt: at,
  turnEndedAt: null,
});

/** Takes a name the CLI reported. A title still waiting to become the name outlives any other. */
export function applyReportedName(
  record: CliSessionRecord,
  name: string,
  chosenByUser: boolean,
): CliSessionRecord {
  if (name === record.name && record.wantedName === null) return record;
  if (record.wantedName !== null && name !== record.wantedName) {
    if (!chosenByUser || name === record.name) return record;
  }
  return { ...record, name, wantedName: null };
}
