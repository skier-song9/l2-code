/** Dot colour of each logical project tag; an untagged project uses a muted dot. */
export const TAG_DOT = {
  company: "bg-info",
  personal: "bg-success",
  school: "bg-warning",
} as const;

export const UNTAGGED_DOT = "bg-muted-foreground/40";
