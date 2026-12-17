import { ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { applyHookEvent } from "./claudeCli.ts";

const at = "2026-01-01T00:00:00.000Z";
const idle: Parameters<typeof applyHookEvent>[0] = {
  threadId: ThreadId.make("thread"),
  sessionId: "first",
  transcriptPath: null,
  activity: "idle",
  turnStartedAt: null,
  turnEndedAt: null,
  askedBy: null,
  agent: "claude",
  name: null,
  title: null,
  wantedName: null,
  scratchpadDirs: [],
  archived: [],
};
type Report = Partial<Parameters<typeof applyHookEvent>[1]> & { hook_event_name: string };
const replay = (reports: ReadonlyArray<Report>) =>
  reports.reduce(
    (record, report) => applyHookEvent(record, { session_id: "first", ...report }, at),
    idle,
  );

const prompt = { hook_event_name: "UserPromptSubmit" };
const ask = { hook_event_name: "PermissionRequest", tool_name: "Bash" };

describe("applyHookEvent", () => {
  it.each<[string, ReadonlyArray<Report>, string]>([
    ["a prompt works until its turn stops", [prompt, { hook_event_name: "Stop" }], "completed"],
    [
      "Esc ends a turn, which sends no Stop",
      [prompt, { hook_event_name: "Interrupt" }],
      "interrupted",
    ],
    [
      "an answered approval goes back to work",
      [prompt, ask, { hook_event_name: "PostToolUse" }],
      "working",
    ],
    [
      "a subagent's tool does not answer the main conversation's approval",
      [prompt, ask, { hook_event_name: "PostToolUse", agent_id: "sub" }],
      "approval",
    ],
    ["a question waits for input", [prompt, { ...ask, tool_name: "AskUserQuestion" }], "input"],
    [
      "compaction starts a session in the middle of a turn",
      [prompt, { hook_event_name: "SessionStart", source: "compact" }],
      "working",
    ],
    [
      "quitting mid-turn ends it",
      [prompt, { hook_event_name: "SessionEnd", reason: "other" }],
      "interrupted",
    ],
  ])("%s", (_name, reports, activity) => {
    expect(replay(reports).activity).toBe(activity);
  });

  it("follows /clear to the new conversation, which is the one to resume", () => {
    const cleared = replay([
      prompt,
      { hook_event_name: "Stop" },
      { hook_event_name: "SessionEnd", reason: "clear" },
      {
        hook_event_name: "SessionStart",
        source: "clear",
        session_id: "second",
        transcript_path: "/second",
      },
    ]);
    expect(cleared).toMatchObject({
      sessionId: "second",
      transcriptPath: "/second",
      activity: "completed",
    });
  });
});
