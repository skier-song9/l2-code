import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ProcessRunner from "../processRunner.ts";
import { withCodexAppServerClient } from "../provider/CodexProvider.ts";
import {
  applyReportedName,
  type CliSessionLaunch,
  type CliSessionRecord,
  type CliSessionStore,
  ended,
  started,
} from "./cliSessionRecord.ts";

const SessionMeta = Schema.Struct({
  type: Schema.Literal("session_meta"),
  payload: Schema.Struct({ source: Schema.Unknown }),
});
const decodeSessionMeta = Schema.decodeUnknownEffect(Schema.fromJsonString(SessionMeta));

const TurnEvent = Schema.Struct({
  timestamp: Schema.String,
  type: Schema.Literal("event_msg"),
  payload: Schema.Struct({
    type: Schema.Literals(["task_started", "task_complete", "turn_aborted"]),
  }),
});
const decodeTurnEvent = Schema.decodeUnknownOption(Schema.fromJsonString(TurnEvent));

const NamedSession = Schema.Struct({ id: Schema.String, thread_name: Schema.String });
const decodeNamedSession = Schema.decodeUnknownOption(Schema.fromJsonString(NamedSession));

/** With a key in the environment Codex could bill the API in place of the user's subscription. */
const UNSET_ENV = ["OPENAI_API_KEY", "CODEX_API_KEY"];
const ROLLOUT = /^rollout-[\dT-]{19}-([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})/;
/** The first line holds the model's instructions, some 20 KB. */
const META_BYTES = 1024 * 1024;
const NAMES_BYTES = 256 * 1024;

const isRunning = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

/** Follows the turns in newly written lines of a Codex transcript. */
function applyTranscriptLines(
  record: CliSessionRecord,
  lines: ReadonlyArray<string>,
): CliSessionRecord {
  let next = record;
  for (const line of lines) {
    // Most lines are message content, far larger than the few that mark a turn.
    if (!/"(?:task_started|task_complete|turn_aborted)"/.test(line.slice(0, 200))) continue;
    const event = decodeTurnEvent(line);
    if (Option.isNone(event)) continue;
    const { timestamp, payload } = event.value;
    next =
      payload.type === "task_started"
        ? started(next, timestamp)
        : ended(next, payload.type === "task_complete" ? "completed" : "interrupted", timestamp);
  }
  return next;
}

/**
 * Codex's side of CLI sessions. Codex runs a hook only after the user trusts it, so this reads what
 * Codex saves on its own: transcripts for the turns and the session index for the names. Neither
 * shows an open approval.
 */
export const makeCodexCli = Effect.fn("makeCodexCli")(function* (input: {
  readonly store: CliSessionStore;
  /** Threads whose user sent a prompt. */
  readonly prompted: PubSub.PubSub<{ readonly threadId: string; readonly at: string }>;
}) {
  const { store, prompted } = input;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* HostProcess.HomeDirectory;
  const environment = yield* HostProcess.Environment;
  const processes = yield* ProcessRunner.ProcessRunner;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const scope = yield* Effect.scope;

  const codexHome = environment.CODEX_HOME?.trim() || path.join(home, ".codex");
  const transcriptsDir = path.join(codexHome, "sessions");
  const namesPath = path.join(codexHome, "session_index.jsonl");

  /** A terminal's process leads its own process group, so its pid names everything it started. */
  const running = new Map<string, number>();
  const readTo = new Map<string, number>();
  /** Conversations that are no thread's, by the process group that has them open. */
  const foreign = new Map<string, number>();

  const lock = yield* Semaphore.make(1);

  const readRange = (file: string, start: number, limit: number) =>
    Effect.scoped(
      Effect.gen(function* () {
        const handle = yield* fileSystem.open(file, { flag: "r" });
        const size = Number((yield* handle.stat).size);
        const from = start < 0 ? Math.max(0, size + start) : Math.min(start, size);
        yield* handle.seek(BigInt(from), "start");
        return Option.getOrElse(
          yield* handle.readAlloc(Math.min(limit, size - from)),
          () => new Uint8Array(),
        );
      }),
    );

  const readTurns = Effect.fnUntraced(function* (record: CliSessionRecord) {
    if (record.transcriptPath === null) return;
    const from = readTo.get(record.threadId) ?? 0;
    const bytes = yield* readRange(record.transcriptPath, from, Number.MAX_SAFE_INTEGER);
    const end = bytes.lastIndexOf(10) + 1;
    if (end === 0) return;
    readTo.set(record.threadId, from + end);
    const lines = new TextDecoder().decode(bytes.subarray(0, end)).split("\n");
    const before = record.turnStartedAt;
    yield* store.update(record.threadId, (current) => applyTranscriptLines(current, lines));
    const after = store.get(record.threadId)?.turnStartedAt ?? null;
    if (after !== null && after !== before) {
      yield* PubSub.publish(prompted, { threadId: record.threadId, at: after });
    }
  });

  /** The process group that has the transcript open and the thread it runs for, if any. */
  const ownerOf = Effect.fnUntraced(function* (transcript: string) {
    const { stdout } = yield* processes.run({ command: "lsof", args: ["-Fg", transcript] });
    const groups = [...stdout.matchAll(/^g(\d+)$/gm)].map((match) => Number(match[1]));
    const ours = [...running].find(([, pid]) => groups.includes(pid));
    if (ours !== undefined) return { threadId: ours[0], group: ours[1] };
    return groups[0] === undefined ? undefined : { threadId: null, group: groups[0] };
  });

  /** Subagents and `codex exec` inside a session save transcripts too. */
  const isMainConversation = Effect.fnUntraced(function* (transcript: string) {
    const [line = ""] = new TextDecoder()
      .decode(yield* readRange(transcript, 0, META_BYTES))
      .split("\n", 1);
    const { source } = (yield* decodeSessionMeta(line)).payload;
    return source === "cli" || source === "vscode";
  });

  const sendName = Effect.fn("CodexCli.sendName")(function* (threadId: string) {
    const record = store.get(threadId);
    // Codex names saved conversations only, so an unsaved one gets its name once it is saved.
    if (!record?.wantedName || record.sessionId === null) return;
    const { sessionId, wantedName: name } = record;
    const sent = yield* Effect.scoped(
      Effect.gen(function* () {
        const { client } = yield* withCodexAppServerClient({ binaryPath: "codex", cwd: home });
        yield* client.request("thread/name/set", { threadId: sessionId, name });
      }),
    ).pipe(
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      Effect.timeout("20 seconds"),
      Effect.tapError((cause) =>
        Effect.logWarning("could not rename the Codex session", { cause }),
      ),
      Effect.isSuccess,
    );
    yield* store.update(threadId, (current) => {
      if (current.wantedName !== name) return current;
      return sent ? applyReportedName(current, name, true) : { ...current, wantedName: null };
    });
  });

  const transcriptChanged = Effect.fn("CodexCli.transcriptChanged")(
    function* (transcript: string) {
      const sessionId = ROLLOUT.exec(path.basename(transcript))?.[1];
      if (sessionId === undefined || running.size === 0) return;
      const known = store
        .all()
        .find((record) => record.agent === "codex" && record.transcriptPath === transcript);
      if (known !== undefined) {
        if (running.has(known.threadId)) yield* readTurns(known);
        return;
      }
      const group = foreign.get(sessionId);
      if (group !== undefined && isRunning(group)) return;
      const opened = yield* ownerOf(transcript);
      if (opened === undefined) return;
      const owner = opened.threadId;
      if (owner === null || !(yield* isMainConversation(transcript))) {
        foreign.set(sessionId, opened.group);
        return;
      }
      readTo.set(owner, 0);
      yield* store.update(owner, (record) => ({
        ...record,
        sessionId,
        transcriptPath: transcript,
      }));
      const adopted = store.get(owner);
      if (adopted !== undefined) yield* readTurns(adopted);
      // `/rename` saves the conversation first and the name a moment later.
      yield* lock
        .withPermits(1)(readNames(owner))
        .pipe(Effect.delay("1 second"), Effect.andThen(sendName(owner)), Effect.forkIn(scope));
    },
    Effect.ignore({ log: true }),
  );

  const readNames = Effect.fn("CodexCli.readNames")(
    /** A conversation `/rename` has just saved already has the name the user chose last. */
    function* (justSaved: string | null) {
      const names = new Map<string, string>();
      const tail = new TextDecoder().decode(yield* readRange(namesPath, -NAMES_BYTES, NAMES_BYTES));
      for (const line of tail.split("\n")) {
        const named = decodeNamedSession(line);
        if (Option.isSome(named)) names.set(named.value.id, named.value.thread_name.trim());
      }
      for (const record of store.all()) {
        const name = record.agent === "codex" ? names.get(record.sessionId ?? "") : undefined;
        if (name) {
          yield* store.update(record.threadId, (current) =>
            applyReportedName(current, name, record.threadId === justSaved),
          );
        }
      }
    },
    Effect.ignore({ log: true }),
  );

  // Codex keeps no folders until its first use, and nobody without a Codex session needs them watched.
  const watchOnce = yield* Effect.cached(
    Effect.gen(function* () {
      yield* fileSystem.makeDirectory(transcriptsDir, { recursive: true, mode: 0o700 });
      yield* fileSystem.watch(transcriptsDir, { recursive: true }).pipe(
        Stream.runForEach((event) =>
          lock.withPermits(1)(transcriptChanged(path.resolve(transcriptsDir, event.path))),
        ),
        Effect.ignore({ log: true }),
        Effect.forkIn(scope),
      );
      yield* fileSystem.watch(codexHome).pipe(
        Stream.filter((event) => path.basename(event.path) === path.basename(namesPath)),
        Stream.runForEach(() => lock.withPermits(1)(readNames(null))),
        Effect.ignore({ log: true }),
        Effect.forkIn(scope),
      );
    }).pipe(Effect.ignore({ log: true })),
  );

  return {
    launch: (record: CliSessionRecord): CliSessionLaunch => ({
      candidates: [
        {
          shell: "codex",
          // Through Codex's shared background server the session would outlive its terminal.
          args: ["--no-daemon", ...(record.sessionId === null ? [] : ["resume", record.sessionId])],
        },
      ],
      env: {},
      unsetEnv: UNSET_ENV,
    }),
    attached: Effect.fn("CodexCli.attached")(function* (record: CliSessionRecord, pid: number) {
      if (record.transcriptPath !== null) {
        const size = yield* fileSystem.stat(record.transcriptPath).pipe(
          Effect.map((info) => Number(info.size)),
          Effect.orElseSucceed(() => 0),
        );
        readTo.set(record.threadId, size);
      }
      running.set(record.threadId, pid);
      yield* watchOnce;
      yield* lock.withPermits(1)(readNames(null));
    }),
    detached: (threadId: string) => void running.delete(threadId),
    /** Starts a Codex process for it, so nobody waits. */
    sendName: (threadId: string) => sendName(threadId).pipe(Effect.forkIn(scope), Effect.asVoid),
  };
});
