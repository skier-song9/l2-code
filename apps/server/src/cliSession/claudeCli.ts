import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import {
  applyReportedName,
  type CliSessionLaunch,
  type CliSessionRecord,
  type CliSessionStore,
  ended,
  isActive,
  started,
} from "./cliSessionRecord.ts";
import { INPUT_MOD_SOURCE } from "./inputMod.ts";

const CliHookEvent = Schema.Struct({
  hook_event_name: Schema.String,
  session_id: Schema.String,
  transcript_path: Schema.optional(Schema.String),
  agent_id: Schema.optional(Schema.String),
  tool_name: Schema.optional(Schema.String),
  source: Schema.optional(Schema.String),
  reason: Schema.optional(Schema.String),
  prompt: Schema.optional(Schema.String),
  scratchpad_dir: Schema.optional(Schema.String),
});
type CliHookEvent = typeof CliHookEvent.Type;
const decodeHookEvent = Schema.decodeUnknownEffect(Schema.fromJsonString(CliHookEvent));

/** What a running Claude keeps in its config folder, and what other sessions address it by. */
const LiveSession = Schema.Struct({
  sessionId: Schema.String,
  name: Schema.optional(Schema.String),
  nameSource: Schema.optional(Schema.String),
});
const decodeLiveSession = Schema.decodeUnknownEffect(Schema.fromJsonString(LiveSession));

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const HOOK_EVENTS = [
  "SessionStart",
  "UserPromptSubmit",
  "PreToolUse",
  "PostToolUse",
  "PostToolUseFailure",
  "PermissionRequest",
  "PermissionDenied",
  "Stop",
  "StopFailure",
  "Interrupt",
  "SessionEnd",
];

// Moving the finished file into place keeps the server from reading half of it. It prints nothing
// and never fails: the CLI shows a hook's failure, and gives its output to the model.
const REPORT_SCRIPT = `#!/bin/sh
[ -n "$L2CODE_CLI_SESSION" ] || exit 0
root=$(dirname "$0")
file=$(mktemp "$root/events/.XXXXXXXXXX") || exit 0
cat > "$file"
mv "$file" "$root/events/$L2CODE_CLI_SESSION$(basename "$file")"
exit 0
`;

/**
 * An API key in the environment would bill the API in place of the subscription the CLI is signed
 * in to. The others make the CLI think another session started it.
 */
const UNSET_ENV = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "CLAUDECODE",
  "CLAUDE_CODE_ENTRYPOINT",
  "CLAUDE_CODE_SESSION_ID",
  "CLAUDE_CODE_CHILD_SESSION",
];

const MAX_SCRATCHPAD_DIRS = 20;

export function applyHookEvent(
  current: CliSessionRecord,
  event: CliHookEvent,
  at: string,
): CliSessionRecord {
  // A session another agent started from this one reports here too, always as a new start.
  const own = event.session_id === current.sessionId;
  if (!own && (event.hook_event_name !== "SessionStart" || event.source === "startup")) {
    return current;
  }
  const scratchpad = event.scratchpad_dir;
  const record =
    scratchpad === undefined || current.scratchpadDirs.includes(scratchpad)
      ? current
      : {
          ...current,
          scratchpadDirs: [...current.scratchpadDirs, scratchpad].slice(-MAX_SCRATCHPAD_DIRS),
        };
  const agent = event.agent_id ?? null;
  switch (event.hook_event_name) {
    case "SessionStart": {
      const next = {
        ...record,
        sessionId: event.session_id,
        transcriptPath: event.transcript_path ?? record.transcriptPath,
      };
      // Compaction reports a start in the middle of a turn.
      if (event.source === "compact" || !isActive(record.activity)) return next;
      return ended(next, "interrupted", at);
    }
    case "UserPromptSubmit":
      return isActive(record.activity) ? record : started(record, at);
    case "PermissionRequest":
      return {
        ...(isActive(record.activity) ? record : started(record, at)),
        activity: event.tool_name === "AskUserQuestion" ? "input" : "approval",
        askedBy: agent,
      };
    case "PreToolUse":
      // Finished background work wakes the CLI without a prompt.
      return agent === null && !isActive(record.activity) ? started(record, at) : record;
    case "PostToolUse":
    case "PostToolUseFailure":
    case "PermissionDenied":
      return (record.activity === "approval" || record.activity === "input") &&
        record.askedBy === agent
        ? { ...record, activity: "working", askedBy: null }
        : record;
    case "Stop":
      return ended(record, "completed", at);
    case "StopFailure":
      return ended(record, "failed", at);
    case "Interrupt":
      return ended(record, "interrupted", at);
    case "SessionEnd":
      return event.reason !== "clear" && isActive(record.activity)
        ? ended(record, "interrupted", at)
        : record;
    default:
      return record;
  }
}

/** Ctrl+Alt+Shift+F5, which the input mod answers by renaming the session to the offered name. */
export const CLAUDE_RENAME_KEY = "\x1b[15;8~";

/** Claude Code's side of CLI sessions: how it starts, and what its hooks and files report. */
export const makeClaudeCli = Effect.fn("makeClaudeCli")(function* (input: {
  readonly root: string;
  readonly store: CliSessionStore;
  /** Threads whose user sent a prompt. */
  readonly prompted: PubSub.PubSub<{ readonly threadId: string; readonly at: string }>;
}) {
  const { root, store, prompted } = input;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* HostProcess.HomeDirectory;
  const environment = yield* HostProcess.Environment;
  const context = yield* Effect.context<FileSystem.FileSystem | Path.Path>();

  const eventsDir = path.join(root, "events");
  const namesDir = path.join(root, "names");
  const settingsPath = path.join(root, "hooks.json");
  const modDir = path.join(root, "input-mod");
  const liveDir = path.join(
    environment.CLAUDE_CONFIG_DIR?.trim() || path.join(home, ".claude"),
    "sessions",
  );

  const write = (filePath: string, contents: string) =>
    writeFileStringAtomically({ filePath, contents }).pipe(Effect.provideContext(context));

  yield* Effect.forEach([eventsDir, namesDir, liveDir], (directory) =>
    fileSystem.makeDirectory(directory, { recursive: true, mode: 0o700 }),
  );
  const reportPath = path.join(root, "report.sh");
  const command = `sh '${reportPath.replaceAll("'", `'\\''`)}'`;
  yield* Effect.all([
    write(reportPath, REPORT_SCRIPT),
    write(
      settingsPath,
      encodeJson({
        hooks: Object.fromEntries(
          HOOK_EVENTS.map((event) => [event, [{ hooks: [{ type: "command", command }] }]]),
        ),
      }),
    ),
    write(
      path.join(modDir, ".claude-plugin", "plugin.json"),
      encodeJson({
        name: "l2-input",
        version: "0.1.0",
        description: "Undo, selection, copy and cut in the prompt",
      }),
    ),
    write(path.join(modDir, "hooks", "hooks.json"), encodeJson({ modules: ["./register.ts"] })),
    write(path.join(modDir, "hooks", "register.ts"), INPUT_MOD_SOURCE),
  ]);

  const readLiveSession = Effect.fnUntraced(function* (file: string) {
    if (!file.endsWith(".json")) return;
    const live = yield* fileSystem
      .readFileString(file)
      .pipe(Effect.flatMap(decodeLiveSession), Effect.option);
    if (Option.isNone(live) || !live.value.name) return;
    const { sessionId, name, nameSource } = live.value;
    const record = store.all().find((candidate) => candidate.sessionId === sessionId);
    if (record === undefined) return;
    yield* store.update(record.threadId, (current) =>
      applyReportedName(current, name, nameSource === "user"),
    );
  });

  const readEvents = Effect.fn("ClaudeCli.readEvents")(
    function* () {
      const names = (yield* fileSystem.readDirectory(eventsDir)).filter(
        (name) => !name.startsWith("."),
      );
      if (names.length === 0) return;
      const files = yield* Effect.forEach(names, (name) => {
        const file = path.join(eventsDir, name);
        return Effect.all({
          threadId: Effect.succeed(name.slice(0, name.lastIndexOf("."))),
          file: Effect.succeed(file),
          mtime: fileSystem.stat(file).pipe(Effect.map((info) => Option.getOrNull(info.mtime))),
          event: fileSystem
            .readFileString(file)
            .pipe(Effect.flatMap(decodeHookEvent), Effect.option),
        });
      });
      files.sort((left, right) => (left.mtime?.getTime() ?? 0) - (right.mtime?.getTime() ?? 0));
      let moved = false;
      for (const { threadId, file, mtime, event } of files) {
        yield* fileSystem.remove(file, { force: true });
        const before = store.get(threadId);
        if (before === undefined || Option.isNone(event)) continue;
        const at = mtime?.toISOString() ?? DateTime.formatIso(yield* DateTime.now);
        yield* store.update(threadId, (record) => applyHookEvent(record, event.value, at));
        moved ||= store.get(threadId)?.sessionId !== before.sessionId;
        if (event.value.hook_event_name === "UserPromptSubmit") {
          yield* PubSub.publish(prompted, { threadId, at });
        }
      }
      // The name of the new conversation may have been written before its start was reported.
      if (moved) {
        for (const name of yield* fileSystem.readDirectory(liveDir)) {
          yield* readLiveSession(path.join(liveDir, name));
        }
      }
    },
    Effect.ignore({ log: true }),
  );

  const lock = yield* Semaphore.make(1);
  const watch = Effect.fnUntraced(function* (
    directory: string,
    onChange: (changed: string) => Effect.Effect<void>,
  ) {
    const watching = yield* Deferred.make<void>();
    yield* fileSystem
      .watch(directory, { onReady: () => Deferred.doneUnsafe(watching, Exit.void) })
      .pipe(
        Stream.runForEach((event) =>
          lock.withPermits(1)(onChange(path.resolve(directory, event.path))),
        ),
        Effect.ensuring(Deferred.succeed(watching, undefined)),
        Effect.ignore({ log: true }),
        Effect.forkScoped,
      );
    yield* Deferred.await(watching);
  });

  yield* readEvents();
  yield* watch(eventsDir, () => readEvents());
  yield* watch(liveDir, readLiveSession);

  const launch = Effect.fn("ClaudeCli.launch")(function* (record: CliSessionRecord) {
    // A conversation nobody wrote in has no file. The CLI refuses to resume it, and takes its id again.
    const exists =
      record.transcriptPath !== null &&
      (yield* fileSystem.exists(record.transcriptPath).pipe(Effect.orElseSucceed(() => false)));
    // A name Claude made up for an untitled conversation changes with every start unless it is given.
    const name = record.wantedName ?? (exists ? record.name : null);
    const args = [
      "--settings",
      settingsPath,
      "--plugin-dir",
      modDir,
      "--permission-mode",
      "auto",
      ...(name === null ? [] : [`--name=${name}`]),
      exists ? "--resume" : "--session-id",
      record.sessionId ?? record.threadId,
    ];
    return {
      candidates: ["claude", path.join(home, ".local", "bin", "claude")].map((shell) => ({
        shell,
        args,
      })),
      env: {
        L2CODE_CLI_SESSION: record.threadId,
        L2CODE_CLI_NAME_FILE: path.join(namesDir, record.threadId),
      },
      unsetEnv: UNSET_ENV,
    } satisfies CliSessionLaunch;
  });

  return {
    launch,
    /** Leaves the wanted name where the mod reads it once the terminal gets CLAUDE_RENAME_KEY. */
    offerName: (record: CliSessionRecord, name: string) =>
      write(path.join(namesDir, record.threadId), name).pipe(Effect.ignore({ log: true })),
  };
});
