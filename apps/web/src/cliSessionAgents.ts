import type { CliSessionAgent } from "@t3tools/contracts";

import { ClaudeAI, type Icon, OpenAI } from "./components/Icons";

/** The agents a terminal session can run; the names are product names, the same in every language. */
export const CLI_SESSION_AGENTS: Record<
  CliSessionAgent,
  { readonly label: string; readonly icon: Icon }
> = {
  claude: { label: "Claude Code", icon: ClaudeAI },
  codex: { label: "Codex", icon: OpenAI },
};
