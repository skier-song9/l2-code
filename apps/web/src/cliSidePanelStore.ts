import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { create } from "zustand";

/** What a CLI session's side panel shows: the session's outputs, or one file. */
export type CliSidePanelView =
  | { readonly kind: "outputs" }
  | { readonly kind: "file"; readonly path: string };

const useCliSidePanelStore = create<{
  readonly byThread: Readonly<Record<string, CliSidePanelView>>;
}>()(() => ({ byThread: {} }));

export const useCliSidePanel = (ref: ScopedThreadRef): CliSidePanelView | null =>
  useCliSidePanelStore((state) => state.byThread[scopedThreadKey(ref)] ?? null);

export function showCliSidePanel(ref: ScopedThreadRef, view: CliSidePanelView | null): void {
  const key = scopedThreadKey(ref);
  useCliSidePanelStore.setState((state) => {
    const { [key]: _closed, ...rest } = state.byThread;
    return { byThread: view === null ? rest : { ...rest, [key]: view } };
  });
}

/** The outputs list, or nothing when it is already showing. */
export function toggleCliOutputs(ref: ScopedThreadRef): void {
  const current = useCliSidePanelStore.getState().byThread[scopedThreadKey(ref)];
  showCliSidePanel(ref, current?.kind === "outputs" ? null : { kind: "outputs" });
}

// Files the panel draws itself; anything else opens in the user's editor as before.
const PREVIEWED_FILE =
  /\.(?:png|jpe?g|gif|webp|avif|bmp|ico|svg|pdf|md|mdx|markdown|html?|csv|tsv|txt|log|mp4|mov|m4v|webm|mp3|wav|m4a|ogg|flac)$/i;

export const isPreviewedFile = (path: string) => PREVIEWED_FILE.test(path);
