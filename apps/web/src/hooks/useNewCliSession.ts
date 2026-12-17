import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { CliSessionAgent, ScopedProjectRef, ThreadGroup } from "@t3tools/contracts";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { type AnyRouter, useRouter } from "@tanstack/react-router";
import { msg } from "gt-react";

import { openCommandPalette } from "../commandPaletteBus";
import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { m } from "../i18n/messages";
import { newThreadId } from "../lib/utils";
import { readSelectedProjectGroupFor } from "../logicalProjects/selection";
import { appAtomRegistry } from "../rpc/atomRegistry";
import {
  cliSessionEnvironment,
  cliSessionsAtom,
  cliSessionsSupportedAtom,
} from "../state/cliSessions";
import { waitForThreadShell } from "../state/entities";
import { waitForAtomValue } from "../state/waitForAtomValue";
import { buildThreadRouteParams } from "../threadRoutes";
import { createChatDraftHandler } from "./useHandleNewThread";

/**
 * Starts a thread as an agent's terminal session, asking which agent unless one is given. Where the
 * environment has no such sessions, as on an older server, it opens a chat draft.
 */
export function createNewCliSessionHandler(router: AnyRouter) {
  const openChatDraft = createChatDraftHandler(router);
  return async (
    projectRef: ScopedProjectRef,
    options?: { readonly group?: ThreadGroup; readonly agent?: CliSessionAgent },
  ): Promise<void> => {
    const { environmentId, projectId } = projectRef;
    if (!appAtomRegistry.get(cliSessionsSupportedAtom(environmentId))) {
      await openChatDraft(projectRef, options);
      return;
    }
    const group = options?.group ?? readSelectedProjectGroupFor(projectRef);
    if (options?.agent === undefined) {
      openCommandPalette({
        pickSessionAgent: { projectRef, ...(group === undefined ? {} : { group }) },
      });
      return;
    }
    const threadRef = scopeThreadRef(environmentId, newThreadId());
    const result = await runAtomCommand(
      appAtomRegistry,
      cliSessionEnvironment.create,
      {
        environmentId,
        input: {
          threadId: threadRef.threadId,
          projectId,
          agent: options.agent,
          title: m(msg("New session")),
          branch: null,
          worktreePath: null,
          ...(group === undefined ? {} : { group }),
        },
      },
      { label: "new CLI session" },
    );
    if (result._tag === "Failure") {
      toastManager.add(
        stackedThreadToast({ type: "error", title: m(msg("Could not start the session")) }),
      );
      return;
    }
    await Promise.all([
      waitForThreadShell(threadRef),
      waitForAtomValue({
        registry: appAtomRegistry,
        atom: cliSessionsAtom(environmentId),
        predicate: (sessions) => sessions.has(threadRef.threadId),
        timeoutMs: 5_000,
      }),
    ]);
    await router.navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(threadRef),
    });
  };
}

export function useNewCliSession() {
  return createNewCliSessionHandler(useRouter());
}
