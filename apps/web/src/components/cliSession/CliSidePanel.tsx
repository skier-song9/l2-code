import { useAtomValue } from "@effect/atom-react";
import type { CliSessionOutput, ProjectId, ScopedThreadRef } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import {
  ArchiveIcon,
  ArrowLeftIcon,
  FileIcon,
  FolderOpenIcon,
  PackageIcon,
  RefreshCwIcon,
  XIcon,
} from "lucide-react";
import { useGT } from "gt-react";
import { lazy, Suspense, useRef } from "react";

import { showCliSidePanel, toggleCliOutputs, useCliSidePanel } from "../../cliSidePanelStore";
import { useRevealPath } from "../../hooks/useRevealPath";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useClientSettings } from "../../hooks/useSettings";
import { formatBytes } from "../../lib/formatBytes";
import {
  cliSessionEnvironment,
  cliSessionOutputsQuery,
  useCliSession,
} from "../../state/cliSessions";
import { useEnvironmentQuery } from "../../state/query";
import { primaryServerKeybindingsAtom, serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { formatDateTimeTimestamp } from "../../timestampFormat";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

const FilePreviewPanel = lazy(() => import("../files/FilePreviewPanel"));

const WIDTH_STORAGE_KEY = "l2code:cli-side-panel-width";
const MIN_WIDTH = 280;

function IconButton({
  label,
  children,
  ...props
}: React.ComponentProps<typeof Button> & { readonly label: string }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={<Button variant="ghost" size="icon-xs" aria-label={label} {...props} />}
      >
        {children}
      </TooltipTrigger>
      <TooltipPopup side="bottom">{label}</TooltipPopup>
    </Tooltip>
  );
}

const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1) || path;
const folderOf = (path: string) => path.slice(0, path.lastIndexOf("/"));

/** Opens and closes the session's outputs beside its terminal. */
export function CliOutputsButton({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const cliSession = useCliSession(threadRef);
  const showing = useCliSidePanel(threadRef)?.kind === "outputs";
  if (!cliSession) return null;
  return (
    <IconButton
      label={gt`Outputs`}
      aria-pressed={showing}
      onClick={() => toggleCliOutputs(threadRef)}
    >
      <PackageIcon />
    </IconButton>
  );
}

/** The session's outputs, or one file, beside the terminal. */
export function CliSidePanel(props: {
  readonly threadRef: ScopedThreadRef;
  readonly cwd: string;
  readonly projectName: string;
  readonly projectId: ProjectId;
}) {
  const { threadRef } = props;
  const { environmentId, threadId } = threadRef;
  const gt = useGT();
  const view = useCliSidePanel(threadRef);
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const availableEditors =
    useAtomValue(serverEnvironment.configValueAtom(environmentId))?.availableEditors ?? [];
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const revealPath = useRevealPath(environmentId);
  const archiveOutput = useAtomCommand(cliSessionEnvironment.archiveOutput, {
    reportFailure: false,
  });
  const outputsQuery = useEnvironmentQuery(
    view === null ? null : cliSessionOutputsQuery({ environmentId, input: { threadId } }),
  );
  const outputs = outputsQuery.data?.outputs ?? null;
  const [width, setWidth] = useLocalStorage(WIDTH_STORAGE_KEY, 480, Schema.Number);
  const panelRef = useRef<HTMLElement>(null);

  if (view === null) return null;
  const close = () => showCliSidePanel(threadRef, null);
  const keep = async (output: CliSessionOutput) => {
    const result = await archiveOutput({ environmentId, input: { threadId, path: output.path } });
    if (result._tag === "Success") {
      outputsQuery.refresh();
      toastManager.add({
        type: "success",
        title: gt`Kept a copy`,
        description: result.value.archivedPath ?? undefined,
      });
      return;
    }
    toastManager.add({
      type: "error",
      title: gt`Could not keep the file`,
      description: output.path,
    });
  };
  const shownPath = view.kind === "file" ? view.path : null;
  const shownOutput =
    shownPath === null
      ? undefined
      : outputs?.find((entry) => entry.path === shownPath || entry.archivedPath === shownPath);

  const startResize = (event: React.PointerEvent<HTMLDivElement>) => {
    const panel = panelRef.current;
    if (!panel || event.button !== 0) return;
    event.preventDefault();
    const right = panel.getBoundingClientRect().right;
    const limit = (panel.parentElement?.getBoundingClientRect().width ?? 1200) - MIN_WIDTH;
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const move = (moveEvent: PointerEvent) =>
      setWidth(Math.round(Math.min(limit, Math.max(MIN_WIDTH, right - moveEvent.clientX))));
    const stop = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", stop);
      handle.removeEventListener("pointercancel", stop);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", stop);
    handle.addEventListener("pointercancel", stop);
  };

  return (
    <aside
      ref={panelRef}
      aria-label={gt`Outputs`}
      className="absolute inset-0 z-10 flex min-h-0 min-w-0 flex-col border-s bg-background @3xl:static @3xl:w-(--panel-width) @3xl:max-w-[70%] @3xl:shrink-0"
      style={{ "--panel-width": `${width}px` } as React.CSSProperties}
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={gt`Resize panel`}
        className="absolute inset-y-0 -start-1 z-20 hidden w-2 cursor-col-resize @3xl:block"
        onPointerDown={startResize}
      />
      <header className="flex h-8 shrink-0 items-center gap-1 border-b pe-1 ps-1.5">
        {view.kind === "file" ? (
          <>
            <IconButton
              label={gt`Back to outputs`}
              onClick={() => showCliSidePanel(threadRef, { kind: "outputs" })}
            >
              <ArrowLeftIcon />
            </IconButton>
            <h2 className="min-w-0 flex-1 truncate text-xs font-medium">{baseName(view.path)}</h2>
            {shownOutput && shownOutput.exists ? (
              <IconButton
                label={shownOutput.archivedPath ? gt`Kept` : gt`Keep a copy`}
                disabled={shownOutput.archivedPath !== null}
                onClick={() => void keep(shownOutput)}
              >
                <ArchiveIcon />
              </IconButton>
            ) : null}
            {revealPath ? (
              <IconButton
                label={revealPath.label}
                onClick={() => void revealPath.reveal(view.path)}
              >
                <FolderOpenIcon />
              </IconButton>
            ) : null}
          </>
        ) : (
          <>
            <h2 className="min-w-0 flex-1 truncate text-xs font-medium">{gt`Outputs`}</h2>
            <IconButton label={gt`Refresh`} onClick={() => outputsQuery.refresh()}>
              <RefreshCwIcon />
            </IconButton>
          </>
        )}
        <IconButton label={gt`Close`} onClick={close}>
          <XIcon />
        </IconButton>
      </header>
      {view.kind === "file" ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <Suspense fallback={null}>
            <FilePreviewPanel
              key={view.path}
              environmentId={environmentId}
              cwd={props.cwd}
              projectName={props.projectName}
              projectId={props.projectId}
              relativePath={view.path}
              threadRef={threadRef}
              composerDraftTarget={threadRef}
              keybindings={keybindings}
              availableEditors={availableEditors}
              openInShortcutEnabled={false}
              revealLine={null}
              revealRequestId={0}
              onOpenFile={(path) => showCliSidePanel(threadRef, { kind: "file", path })}
              onNavigateFolder={(path) => showCliSidePanel(threadRef, { kind: "file", path })}
              folderTrail={undefined}
              onPendingChange={() => {}}
              selectedFilePending={false}
              workspaceMutationId={null}
            />
          </Suspense>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <p className="px-3 pt-2 pb-1 text-xs text-muted-foreground">
            {gt`Files this session left in temporary folders, newest first. macOS clears them after a few days unused, so keep a copy of the ones you need.`}
          </p>
          {outputs !== null && outputs.length === 0 ? (
            <p className="px-3 py-6 text-center text-xs text-muted-foreground" role="status">
              {gt`No files yet.`}
            </p>
          ) : null}
          <ul className="pb-2">
            {outputs?.map((output) => {
              const opens = output.exists ? output.path : output.archivedPath;
              return (
                <li key={output.path} className="flex items-center gap-1 pe-1">
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 items-center gap-2 px-3 py-1.5 text-start hover:bg-accent"
                    onClick={() => {
                      if (opens) showCliSidePanel(threadRef, { kind: "file", path: opens });
                    }}
                  >
                    <FileIcon className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs">{baseName(output.path)}</span>
                      <span className="block truncate text-2xs text-muted-foreground">
                        {output.modifiedAt
                          ? formatDateTimeTimestamp(output.modifiedAt, timestampFormat)
                          : null}
                        {" · "}
                        {formatBytes(output.sizeBytes)}
                        {" · "}
                        {output.archivedPath === null
                          ? folderOf(output.path)
                          : output.exists
                            ? gt`Kept`
                            : gt`Kept; cleared from its folder`}
                      </span>
                    </span>
                  </button>
                  {output.exists && output.archivedPath === null ? (
                    <IconButton label={gt`Keep a copy`} onClick={() => void keep(output)}>
                      <ArchiveIcon />
                    </IconButton>
                  ) : null}
                  {revealPath && opens ? (
                    <IconButton
                      label={revealPath.label}
                      onClick={() => void revealPath.reveal(opens)}
                    >
                      <FolderOpenIcon />
                    </IconButton>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </aside>
  );
}
