import { useAtomValue } from "@effect/atom-react";
import {
  type CliSessionsByThread,
  createCliSessionEnvironmentAtoms,
} from "@t3tools/client-runtime/state/cli-session";
import { createEnvironmentRpcQueryAtomFamily } from "@t3tools/client-runtime/state/runtime";
import {
  type CliSession,
  type EnvironmentId,
  type ScopedThreadRef,
  WS_METHODS,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentUnreachableAtom } from "./presentation";
import { environmentServerConfigsAtom } from "./server";

export const cliSessionEnvironment = createCliSessionEnvironmentAtoms(connectionAtomRuntime);

const NO_CLI_SESSIONS: CliSessionsByThread = new Map();

export const cliSessionsSupportedAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make(
    (get) =>
      get(environmentServerConfigsAtom).get(environmentId)?.environment.capabilities.cliSessions ===
      true,
  ).pipe(Atom.withLabel(`web-cli-sessions-supported:${environmentId}`)),
);

/** Null until a reachable environment has said which threads are CLI sessions. */
const loadedCliSessionsAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get): CliSessionsByThread | null => {
    const unanswered = () =>
      get(environmentUnreachableAtom(environmentId)) ? NO_CLI_SESSIONS : null;
    if (!get(environmentServerConfigsAtom).has(environmentId)) return unanswered();
    if (!get(cliSessionsSupportedAtom(environmentId))) return NO_CLI_SESSIONS;
    const result = get(cliSessionEnvironment.sessions({ environmentId, input: null }));
    return AsyncResult.isInitial(result)
      ? unanswered()
      : AsyncResult.getOrElse(result, () => NO_CLI_SESSIONS);
  }).pipe(Atom.withLabel(`web-cli-sessions-loaded:${environmentId}`)),
);

export const cliSessionsAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => get(loadedCliSessionsAtom(environmentId)) ?? NO_CLI_SESSIONS).pipe(
    Atom.withLabel(`web-cli-sessions:${environmentId}`),
  ),
);

export const readCliSession = (ref: ScopedThreadRef): CliSession | undefined =>
  appAtomRegistry.get(cliSessionsAtom(ref.environmentId)).get(ref.threadId);

const noSessionsAtom = Atom.make<CliSessionsByThread | null>(NO_CLI_SESSIONS);

/** The thread's CLI session, null for a chat thread, undefined until the environment answers. */
export function useCliSession(ref: ScopedThreadRef | null): CliSession | null | undefined {
  return useAtomValue(
    ref === null ? noSessionsAtom : loadedCliSessionsAtom(ref.environmentId),
    (sessions) => (sessions === null ? undefined : ((ref && sessions.get(ref.threadId)) ?? null)),
  );
}

const turnEndedAtom = Atom.family((key: string) => {
  const [environmentId = "", threadId = ""] = key.split("\n");
  return Atom.make(
    (get) =>
      get(cliSessionsAtom(environmentId as EnvironmentId)).get(threadId as CliSession["threadId"])
        ?.turnEndedAt,
  ).pipe(Atom.withLabel(`web-cli-session-turn-ended:${key}`));
});

/** Files the session left in temporary folders, asked again whenever one of its turns ends. */
export const cliSessionOutputsQuery = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:cli-sessions:outputs",
  tag: WS_METHODS.cliSessionOutputs,
  staleTimeMs: 0,
  refreshTrigger: ({ environmentId, input }) =>
    turnEndedAtom(`${environmentId}\n${input.threadId}`),
});
