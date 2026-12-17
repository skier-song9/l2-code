import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  CLI_SESSION_TERMINAL_ID,
  type CliSessionAgent,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { projectScriptCwd, projectScriptRuntimeEnv } from "@t3tools/shared/projectScripts";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { lazy, type ReactNode, Suspense, use, useState } from "react";

import { TYPOGRAPHY_ADVANCED_STORAGE_KEY } from "../appearanceFonts";
import { CLI_SESSION_AGENTS } from "../cliSessionAgents";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { trackRequiredChunkLoad } from "../lib/chunkReloadGuard";
import { focusTerminal } from "../lib/terminalFocus";
import { useCliSession } from "../state/cliSessions";
import { useProject, useQuietThreadShell } from "../state/entities";
import { primaryServerKeybindingsAtom } from "../state/server";
import { terminalEnvironment } from "../state/terminal";
import { useKnownTerminalSessions } from "../state/terminalSessions";
import { useAtomCommand } from "../state/use-atom-command";
import { HiddenThreadContext } from "./chat/backgroundThread";
import { ThreadVisitWatermark } from "./chat/ThreadVisitWatermark";
import { Button } from "./ui/button";
import { showCliSidePanel } from "../cliSidePanelStore";
import { CliSidePanel } from "./cliSession/CliSidePanel";
import { useRevealPath } from "../hooks/useRevealPath";

const TerminalViewport = lazy(() =>
  trackRequiredChunkLoad(() =>
    import("./ThreadTerminalDrawer").then((module) => ({ default: module.TerminalViewport })),
  ),
);

/** A thread whose session is an agent's own terminal UI. */
export function CliSessionPane({
  threadRef,
  agent,
  autoFocus,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly agent: CliSessionAgent;
  readonly autoFocus: boolean;
}) {
  const gt = useGT();
  const { environmentId, threadId } = threadRef;
  const { label } = CLI_SESSION_AGENTS[agent];
  const shell = useQuietThreadShell(threadRef);
  const project = useProject(shell ? scopeProjectRef(environmentId, shell.projectId) : null);
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const [advancedTypography] = useLocalStorage(
    TYPOGRAPHY_ADVANCED_STORAGE_KEY,
    false,
    Schema.Boolean,
  );
  const hidden = use(HiddenThreadContext);
  const openTerminal = useAtomCommand(terminalEnvironment.open);
  const revealPath = useRevealPath(environmentId);
  // A settled session's terminal is gone from the list, so its end is only seen as it happens.
  const [closed, setClosed] = useState(false);
  const status = useKnownTerminalSessions(threadRef)?.find(
    (session) => session.target.terminalId === CLI_SESSION_TERMINAL_ID,
  )?.state.status;
  const ended = status === undefined ? closed : status !== "running" && status !== "starting";

  if (shell === null || project === null) return null;
  const launch = {
    cwd: projectScriptCwd({
      project: { cwd: project.workspaceRoot },
      worktreePath: shell.worktreePath,
    }),
    worktreePath: shell.worktreePath,
    env: projectScriptRuntimeEnv({
      project: { cwd: project.workspaceRoot },
      worktreePath: shell.worktreePath,
    }),
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-(--terminal-background)">
      <div className="@container relative flex min-h-0 flex-1">
        <div className="min-h-0 min-w-0 flex-1">
          <Suspense fallback={null}>
            <TerminalViewport
              threadRef={threadRef}
              threadId={threadId}
              terminalId={CLI_SESSION_TERMINAL_ID}
              terminalLabel={label}
              cwd={launch.cwd}
              worktreePath={launch.worktreePath}
              runtimeEnv={launch.env}
              advancedTypography={advancedTypography}
              onSessionExited={() => setClosed(true)}
              autoFocus={autoFocus}
              visible={!hidden}
              keybindings={keybindings}
              onPreviewFile={(path) => showCliSidePanel(threadRef, { kind: "file", path })}
              {...(revealPath
                ? { onRevealPath: (path: string) => void revealPath.reveal(path) }
                : {})}
            />
          </Suspense>
        </div>
        <CliSidePanel
          threadRef={threadRef}
          cwd={launch.cwd}
          projectName={project.title}
          projectId={project.id}
        />
      </div>
      {ended ? (
        <div className="flex shrink-0 items-center justify-between gap-3 border-t bg-background px-3 py-2">
          <p className="text-xs text-muted-foreground" role="status">
            {gt`${{ agent: label }} has ended. Opening it again continues the conversation.`}
          </p>
          <Button
            size="xs"
            variant="outline"
            onClick={() => {
              setClosed(false);
              focusTerminal(threadRef, CLI_SESSION_TERMINAL_ID);
              void openTerminal({
                environmentId,
                input: { threadId, terminalId: CLI_SESSION_TERMINAL_ID, ...launch },
              });
            }}
          >
            {gt`Open again`}
          </Button>
        </div>
      ) : null}
      <ThreadVisitWatermark threadRef={threadRef} />
    </div>
  );
}

/** The thread's CLI session, or `children`, its chat. */
export function CliSessionOrChat(props: {
  readonly threadRef: ScopedThreadRef;
  readonly autoFocus: boolean;
  readonly children: ReactNode;
}) {
  const cliSession = useCliSession(props.threadRef);
  if (cliSession === undefined) return null;
  return cliSession === null ? (
    props.children
  ) : (
    <CliSessionPane
      threadRef={props.threadRef}
      agent={cliSession.agent}
      autoFocus={props.autoFocus}
    />
  );
}
