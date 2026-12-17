import {
  CLI_SESSION_TERMINAL_ID,
  type CliSessionAgent,
  CliSessionCreateError,
  type CliSessionCreateInput,
  CommandId,
  DEFAULT_MODEL_BY_PROVIDER,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  DEFAULT_RUNTIME_MODE,
  defaultInstanceIdForDriver,
  ProviderDriverKind,
  ThreadId,
} from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as TerminalManager from "../terminal/Manager.ts";
import * as CliSessions from "./CliSessions.ts";

const DRIVER: Record<CliSessionAgent, ProviderDriverKind> = {
  claude: ProviderDriverKind.make("claudeAgent"),
  codex: ProviderDriverKind.make("codex"),
};

/** Threads for CLI sessions: their creation, their names, and the end of their process. */
export class CliSessionThreads extends Context.Service<
  CliSessionThreads,
  {
    readonly create: (input: CliSessionCreateInput) => Effect.Effect<void, CliSessionCreateError>;
  }
>()("t3/cliSession/CliSessionThreads") {}

const make = Effect.gen(function* () {
  const cliSessions = yield* CliSessions.CliSessions;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const terminals = yield* TerminalManager.TerminalManager;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const random = yield* SecureRandom.SecureRandom;

  const create = Effect.fn("CliSessionThreads.create")(
    function* (input: CliSessionCreateInput) {
      const { agent, threadId, title } = input;
      const driver = DRIVER[agent];
      yield* cliSessions.register({ threadId, agent, title });
      yield* threads.dispatch({
        type: "thread.create",
        commandId: CommandId.make(`cli-session:${input.threadId}:create`),
        createdBy: "user",
        creationSource: "web",
        threadId: input.threadId,
        projectId: input.projectId,
        title: input.title,
        // Only names the provider in lists; the CLI picks its own model.
        modelSelection: {
          instanceId: defaultInstanceIdForDriver(driver),
          model: DEFAULT_MODEL_BY_PROVIDER[driver]!,
        },
        runtimeMode: DEFAULT_RUNTIME_MODE,
        interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
        branch: input.branch,
        worktreePath: input.worktreePath,
        ...(input.group === undefined ? {} : { group: input.group }),
      });
      // Its turns are no runs, so the thread looks untouched to the settlement sweep.
      yield* threads.dispatch({
        type: "thread.auto-settle.set",
        commandId: CommandId.make(`cli-session:${input.threadId}:keep`),
        threadId: input.threadId,
        enabled: false,
      });
    },
    (effect, input) =>
      effect.pipe(
        Effect.mapError((cause) => new CliSessionCreateError({ threadId: input.threadId, cause })),
      ),
  );

  // The CLI's name for the session is the thread's title, whichever of the two the user changes.
  // Handled in one line, so a title this writes is never taken for one the user wrote.
  const takeName = Effect.fn("CliSessionThreads.takeName")(
    function* ({ threadId, name }: Stream.Success<typeof cliSessions.names>) {
      yield* cliSessions.named(threadId, name);
      const shell = yield* threads.getThreadShell(threadId);
      if (shell === null || shell.title === name) return;
      yield* threads.dispatch({
        type: "thread.metadata.update",
        commandId: CommandId.make(`cli-session:${threadId}:name:${yield* random.uuidV4()}`),
        threadId,
        title: name,
      });
    },
    Effect.ignore({ log: true }),
  );
  const giveName = Effect.fn("CliSessionThreads.giveName")(
    function* (threadId: ThreadId) {
      // The event may be older than a name this has written since.
      const shell = yield* threads.getThreadShell(threadId);
      if (shell === null) return;
      const keys = yield* cliSessions.titled(threadId, shell.title);
      if (keys === null) return;
      // A session that is not running takes the name when it starts.
      yield* terminals
        .write({ threadId, terminalId: CLI_SESSION_TERMINAL_ID, data: keys })
        .pipe(Effect.ignore);
    },
    Effect.ignore({ log: true }),
  );
  yield* Stream.merge(
    cliSessions.names.pipe(Stream.map(takeName)),
    orchestrator.streamDomainEvents.pipe(
      Stream.filterMap((event) =>
        event.type === "thread.metadata-updated"
          ? Result.succeed(giveName(event.threadId))
          : Result.failVoid,
      ),
    ),
  ).pipe(
    Stream.runForEach((change) => change),
    Effect.ignore({ log: true }),
    Effect.forkScoped,
  );

  // As a message does in a chat, work in a settled session brings it back.
  const followPrompt = Effect.fn("CliSessionThreads.followPrompt")(
    function* ({ threadId: id, at }: Stream.Success<typeof cliSessions.prompts>) {
      const threadId = ThreadId.make(id);
      const shell = yield* threads.getThreadShell(threadId);
      if (shell?.settledOverride !== "settled") return;
      yield* threads.dispatch({
        type: "thread.unsettle",
        commandId: CommandId.make(`cli-session:${threadId}:unsettle:${at}`),
        threadId,
        reason: "user",
      });
    },
    Effect.ignore({ log: true }),
  );
  yield* cliSessions.prompts.pipe(Stream.runForEach(followPrompt), Effect.forkScoped);

  yield* Effect.acquireRelease(
    terminals.subscribe((event) => {
      if (event.terminalId !== CLI_SESSION_TERMINAL_ID) return Effect.void;
      switch (event.type) {
        case "started":
        case "restarted":
          return event.snapshot.pid === null
            ? Effect.void
            : cliSessions.attached(event.threadId, event.snapshot.pid);
        case "exited":
        case "closed":
        case "error":
          return cliSessions.stopped(event.threadId);
        default:
          return Effect.void;
      }
    }),
    (unsubscribe) => Effect.sync(unsubscribe),
  );

  return CliSessionThreads.of({ create });
});

export const layer = Layer.effect(CliSessionThreads, make);
