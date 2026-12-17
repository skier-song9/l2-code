import type { EnvironmentId } from "@t3tools/contracts";
import { msg, useMessages } from "gt-react";

import { toastManager } from "../components/ui/toast";
import { useFileContextMenu } from "../fileContextMenu";
import { shellEnvironment } from "../state/shell";
import { useAtomCommand } from "../state/use-atom-command";

/** Shows a host path, inside a project or not, in Finder or the platform's file manager. */
export function useRevealPath(environmentId: EnvironmentId) {
  const { capabilities } = useFileContextMenu(environmentId);
  const openInEditor = useAtomCommand(shellEnvironment.openInEditor, { reportFailure: false });
  const resolve = useMessages();
  const label = capabilities.revealLabel;
  const reveal = async (path: string) => {
    const result = await openInEditor({
      environmentId,
      input: { cwd: path, editor: "file-manager", position: {}, reveal: true },
    });
    if (result._tag !== "Failure") return;
    toastManager.add({
      type: "error",
      title: resolve(msg("Unable to reveal file")),
      description: path,
    });
  };
  return label === undefined ? null : { label, reveal };
}
