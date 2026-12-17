import { CliSessionOutputError, type CliSessionOutput, type ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";

import type { CliSessionStore } from "./cliSessionRecord.ts";

// macOS clears these after a few days unused.
const TEMP_PATH = /(?:\/private)?\/(?:tmp|var\/folders)\/[^\s"'`<>|*?()[\]{}\\,;]+/g;
// Claude's own files for background work, not anything the session made.
const CLAUDE_TASK_FILE = /\/claude-\d+\/[^/]+\/[^/]+\/tasks\//;
const SKIPPED_DIRS = new Set(["node_modules", "__pycache__", "venv"]);
const MAX_FILES = 300;
// Scratchpads are walked further than they are listed, so the newest files are the ones shown.
const MAX_WALKED = 3000;
const READ_CHUNK = 4 * 1024 * 1024;
const MAX_DEPTH = 5;

/** What a session left in temporary folders, and the copies the user kept. */
export const makeCliSessionOutputs = Effect.fn("makeCliSessionOutputs")(function* (input: {
  readonly root: string;
  readonly store: CliSessionStore;
}) {
  const { store } = input;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const archiveRoot = path.join(input.root, "outputs");
  // Transcripts only grow, so each is read once from where the last read stopped.
  const mentions = new Map<string, { readTo: number; paths: Set<string> }>();

  const readChunk = (file: string, start: number) =>
    Effect.scoped(
      Effect.gen(function* () {
        const handle = yield* fileSystem.open(file, { flag: "r" });
        const size = Number((yield* handle.stat).size);
        const from = Math.min(start, size);
        yield* handle.seek(BigInt(from), "start");
        return Option.getOrElse(
          yield* handle.readAlloc(Math.min(READ_CHUNK, size - from)),
          () => new Uint8Array(),
        );
      }),
    );

  const readLock = yield* Semaphore.make(1);
  const mentioned = (transcript: string | null) =>
    readLock.withPermits(1)(
      Effect.gen(function* () {
        if (transcript === null) return [];
        const seen = mentions.get(transcript) ?? { readTo: 0, paths: new Set<string>() };
        mentions.set(transcript, seen);
        for (;;) {
          const bytes = yield* readChunk(transcript, seen.readTo).pipe(
            Effect.orElseSucceed(() => new Uint8Array()),
          );
          const end = bytes.lastIndexOf(10) + 1;
          // A line longer than a chunk is skipped rather than read forever.
          if (end === 0 && bytes.length < READ_CHUNK) break;
          const text = new TextDecoder().decode(bytes.subarray(0, end));
          for (const [found] of text.matchAll(TEMP_PATH)) {
            const trimmed = found.replace(/[.:]+$/, "");
            if (!CLAUDE_TASK_FILE.test(trimmed)) seen.paths.add(trimmed);
          }
          seen.readTo += end === 0 ? bytes.length : end;
          if (bytes.length < READ_CHUNK) break;
        }
        return [...seen.paths];
      }),
    );

  const walk = Effect.fnUntraced(function* (
    directory: string,
    depth: number,
    found: string[],
  ): Effect.fn.Return<void> {
    const names = yield* fileSystem.readDirectory(directory).pipe(Effect.orElseSucceed(() => []));
    for (const name of names) {
      if (found.length >= MAX_WALKED) return;
      if (name.startsWith(".")) continue;
      const child = path.join(directory, name);
      const info = yield* fileSystem.stat(child).pipe(Effect.option);
      if (Option.isNone(info)) continue;
      if (info.value.type === "File") found.push(child);
      else if (info.value.type === "Directory" && depth < MAX_DEPTH && !SKIPPED_DIRS.has(name)) {
        yield* walk(child, depth + 1, found);
      }
    }
  });

  const describe = Effect.fnUntraced(function* (file: string) {
    const info = yield* fileSystem.stat(file).pipe(Effect.option);
    if (Option.isNone(info) || info.value.type !== "File") return null;
    return {
      sizeBytes: Number(info.value.size),
      modifiedAt: Option.getOrNull(info.value.mtime)?.toISOString() ?? null,
    };
  });

  const list = Effect.fn("CliSessionOutputs.list")(function* (threadId: ThreadId) {
    const record = store.get(threadId);
    if (record === undefined) return [];
    const files: string[] = [];
    for (const directory of record.scratchpadDirs) yield* walk(directory, 0, files);
    const candidates = [...files, ...(yield* mentioned(record.transcriptPath))];
    const outputs = new Map<string, CliSessionOutput>();
    for (const candidate of candidates) {
      const real = yield* fileSystem.realPath(candidate).pipe(Effect.option);
      if (Option.isNone(real) || outputs.has(real.value)) continue;
      const file = yield* describe(real.value);
      if (file !== null) {
        outputs.set(real.value, { path: real.value, ...file, exists: true, archivedPath: null });
      }
    }
    for (const { from, to } of record.archived) {
      // The user may have deleted the copy.
      const copy = yield* describe(to);
      if (copy === null) continue;
      const original = outputs.get(from);
      outputs.set(
        from,
        original
          ? { ...original, archivedPath: to }
          : { path: from, ...copy, exists: false, archivedPath: to },
      );
    }
    return [...outputs.values()]
      .toSorted((left, right) => (right.modifiedAt ?? "").localeCompare(left.modifiedAt ?? ""))
      .slice(0, MAX_FILES);
  });

  const freeName = Effect.fnUntraced(function* (directory: string, name: string) {
    const extension = path.extname(name);
    const stem = name.slice(0, name.length - extension.length);
    for (let index = 1; ; index += 1) {
      const candidate = path.join(directory, index === 1 ? name : `${stem}-${index}${extension}`);
      if (!(yield* fileSystem.exists(candidate))) return candidate;
    }
  });

  const archive = Effect.fn("CliSessionOutputs.archive")(function* (
    threadId: ThreadId,
    from: string,
  ) {
    const output = (yield* list(threadId)).find((candidate) => candidate.path === from);
    if (output === undefined || !output.exists) {
      return yield* new CliSessionOutputError({ threadId, path: from, cause: "not an output" });
    }
    const directory = path.join(archiveRoot, threadId);
    const kept = yield* Effect.gen(function* () {
      yield* fileSystem.makeDirectory(directory, { recursive: true });
      const to = output.archivedPath ?? (yield* freeName(directory, path.basename(from)));
      yield* fileSystem.copyFile(from, to);
      return to;
    }).pipe(Effect.mapError((cause) => new CliSessionOutputError({ threadId, path: from, cause })));
    yield* store.update(threadId, (record) => ({
      ...record,
      archived: [...record.archived.filter((entry) => entry.from !== from), { from, to: kept }],
    }));
    return { ...output, archivedPath: kept };
  });

  return { list, archive };
});
