import {
  CLI_SESSION_TERMINAL_ID,
  type CliSession,
  type CliSessionAgent,
  type CliSessionOutput,
  type CliSessionOutputError,
  type CliSessionStreamEvent,
  type ThreadId,
} from "@t3tools/contracts";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import { CLAUDE_RENAME_KEY, makeClaudeCli } from "./claudeCli.ts";
import {
  type CliSessionLaunch,
  CliSessionRecord,
  type CliSessionStore,
  ended,
  isActive,
} from "./cliSessionRecord.ts";
import { makeCodexCli } from "./codexCli.ts";
import { makeCliSessionOutputs } from "./outputs.ts";

const CliSessionFile = Schema.fromJsonString(Schema.Array(CliSessionRecord));
const decodeFile = Schema.decodeUnknownEffect(CliSessionFile);
const encodeFile = Schema.encodeEffect(CliSessionFile);

const present = (record: CliSessionRecord): CliSession => ({
  threadId: record.threadId,
  agent: record.agent,
  activity: record.activity,
  turnStartedAt: record.turnStartedAt,
  turnEndedAt: record.turnEndedAt,
});

export class CliSessionStorageError extends Schema.TaggedError<CliSessionStorageError>()(
  "CliSessionStorageError",
  { path: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return "Could not save the CLI sessions.";
  }
}

/** Threads whose session is an agent's own terminal UI, and what that CLI last reported. */
export class CliSessions extends Context.Service<
  CliSessions,
  {
    /** Must land before the thread exists, so no client shows the thread as a chat. */
    readonly register: (input: {
      readonly threadId: ThreadId;
      readonly agent: CliSessionAgent;
      readonly title: string;
    }) => Effect.Effect<void, CliSessionStorageError>;
    /** What a terminal runs in place of a shell; none for every other terminal. */
    readonly launch: (input: {
      readonly threadId: string;
      readonly terminalId: string;
    }) => Effect.Effect<Option.Option<CliSessionLaunch>>;
    /** The CLI runs in a terminal process with this id. */
    readonly attached: (threadId: string, pid: number) => Effect.Effect<void>;
    /** The CLI's process is gone, which a killed CLI does not report itself. */
    readonly stopped: (threadId: string) => Effect.Effect<void>;
    /** The thread now carries the name the CLI reported. */
    readonly named: (threadId: string, name: string) => Effect.Effect<void>;
    /**
     * The thread has this title. One that is neither the name nor the title it had becomes the name;
     * the result is what to type into the CLI's terminal for that, or null.
     */
    readonly titled: (threadId: string, title: string) => Effect.Effect<string | null>;
    /** A snapshot, then every change. */
    readonly changes: Stream.Stream<CliSessionStreamEvent>;
    /** Names as the CLI reports them. */
    readonly names: Stream.Stream<{ readonly threadId: ThreadId; readonly name: string }>;
    /** Every prompt the user sent. */
    readonly prompts: Stream.Stream<{ readonly threadId: string; readonly at: string }>;
    /** Files the session left in temporary folders, newest first, and the ones the user kept. */
    readonly outputs: (threadId: ThreadId) => Effect.Effect<ReadonlyArray<CliSessionOutput>>;
    /** Copies one of `outputs` into the app's data, where the system does not clear it. */
    readonly archiveOutput: (
      threadId: ThreadId,
      path: string,
    ) => Effect.Effect<CliSessionOutput, CliSessionOutputError>;
  }
>()("t3/cliSession/CliSessions") {}

const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const random = yield* SecureRandom.SecureRandom;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const context = yield* Effect.context<FileSystem.FileSystem | Path.Path>();

  const root = path.join(stateDir, "cli-sessions");
  const recordsPath = path.join(root, "sessions.json");
  yield* fileSystem.makeDirectory(root, { recursive: true });

  const records = new Map<string, CliSessionRecord>();
  if (yield* fileSystem.exists(recordsPath)) {
    const stored = yield* fileSystem.readFileString(recordsPath).pipe(
      Effect.flatMap(decodeFile),
      Effect.catch((cause) =>
        // The next save would replace the file, and with it every session it still names.
        fileSystem
          .copyFile(recordsPath, `${recordsPath}.unreadable`)
          .pipe(
            Effect.andThen(
              Effect.logWarning("could not read the CLI sessions", { path: recordsPath, cause }),
            ),
            Effect.as([]),
          ),
      ),
    );
    for (const record of stored) records.set(record.threadId, record);
  }

  const changed = yield* PubSub.unbounded<CliSessionStreamEvent>();
  const renamed = yield* PubSub.unbounded<{ readonly threadId: ThreadId; readonly name: string }>();
  const prompted = yield* PubSub.unbounded<{ readonly threadId: string; readonly at: string }>();
  const lock = yield* Semaphore.make(1);
  const save = lock.withPermits(1)(
    Effect.suspend(() => encodeFile([...records.values()])).pipe(
      Effect.flatMap((contents) =>
        writeFileStringAtomically({ filePath: recordsPath, contents }).pipe(
          Effect.provideContext(context),
        ),
      ),
      Effect.mapError((cause) => new CliSessionStorageError({ path: recordsPath, cause })),
    ),
  );

  const store: CliSessionStore = {
    all: () => [...records.values()],
    get: (threadId) => records.get(threadId),
    update: Effect.fnUntraced(function* (threadId, change) {
      const record = records.get(threadId);
      if (record === undefined) return;
      const next = change(record);
      if (next === record) return;
      records.set(threadId, next);
      yield* PubSub.publish(changed, { type: "updated", session: present(next) });
      if (next.name !== null && next.name !== record.name) {
        yield* PubSub.publish(renamed, { threadId: next.threadId, name: next.name });
      }
      yield* save.pipe(Effect.ignore({ log: true }));
    }),
  };

  const claude = yield* makeClaudeCli({ root, store, prompted });
  const codex = yield* makeCodexCli({ store, prompted });
  const outputs = yield* makeCliSessionOutputs({ root, store });

  const register = Effect.fn("CliSessions.register")(function* ({
    threadId,
    agent,
    title,
  }: {
    readonly threadId: ThreadId;
    readonly agent: CliSessionAgent;
    readonly title: string;
  }) {
    const record: CliSessionRecord = {
      threadId,
      agent,
      sessionId: agent === "claude" ? yield* random.uuidV4() : null,
      transcriptPath: null,
      activity: "idle",
      turnStartedAt: null,
      turnEndedAt: null,
      askedBy: null,
      name: null,
      title,
      wantedName: null,
      scratchpadDirs: [],
      archived: [],
    };
    records.set(threadId, record);
    yield* PubSub.publish(changed, { type: "updated", session: present(record) });
    yield* save;
  });

  const launch: CliSessions["Service"]["launch"] = Effect.fn("CliSessions.launch")(
    function* (input) {
      const record = records.get(input.threadId);
      if (record === undefined || input.terminalId !== CLI_SESSION_TERMINAL_ID)
        return Option.none();
      return Option.some(
        record.agent === "codex" ? codex.launch(record) : yield* claude.launch(record),
      );
    },
  );

  const attached = Effect.fn("CliSessions.attached")(function* (threadId: string, pid: number) {
    const record = records.get(threadId);
    if (record?.agent === "codex") yield* codex.attached(record, pid);
  });

  const stopped = Effect.fn("CliSessions.stopped")(function* (threadId: string) {
    codex.detached(threadId);
    const at = DateTime.formatIso(yield* DateTime.now);
    yield* store.update(threadId, (record) =>
      isActive(record.activity) ? ended(record, "interrupted", at) : record,
    );
  });

  const named = (threadId: string, name: string) =>
    store.update(threadId, (record) =>
      record.title === name ? record : { ...record, title: name },
    );

  const titled = Effect.fn("CliSessions.titled")(function* (threadId: string, title: string) {
    const before = records.get(threadId);
    if (before === undefined || before.title === title) return null;
    const rename = before.title !== null && title !== before.name;
    yield* store.update(threadId, (record) => ({
      ...record,
      title,
      wantedName: rename ? title : null,
    }));
    const record = records.get(threadId);
    if (!rename || record === undefined) return null;
    if (record.agent === "codex") {
      yield* codex.sendName(threadId);
      return null;
    }
    yield* claude.offerName(record, title);
    return CLAUDE_RENAME_KEY;
  });

  // The server's terminals end with it, so a turn it left open is over.
  yield* Effect.forEach([...records.keys()], stopped, { discard: true });

  return CliSessions.of({
    register,
    launch,
    attached,
    stopped,
    named,
    titled,
    changes: Stream.unwrap(
      Effect.gen(function* () {
        // Subscribed before the snapshot, so a change between the two arrives twice, never not at all.
        const updates = yield* PubSub.subscribe(changed);
        return Stream.concat(
          Stream.sync((): CliSessionStreamEvent => ({
            type: "snapshot",
            sessions: [...records.values()].map(present),
          })),
          Stream.fromSubscription(updates),
        );
      }),
    ),
    names: Stream.fromPubSub(renamed),
    prompts: Stream.fromPubSub(prompted),
    outputs: outputs.list,
    archiveOutput: outputs.archive,
  });
});

export const layer = Layer.effect(CliSessions, make);
