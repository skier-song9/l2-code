import { createFileRoute } from "@tanstack/react-router";

/** The active board while it has no session to name in the URL. The chat layout draws it. */
export const Route = createFileRoute("/_chat/board")({ component: () => null });
