import { DEFAULT_LOCALE } from "./locales";

/**
 * L2-code says "session" where T3 Code says "thread". Reworded as a catalog loads, so the source and
 * the catalogs stay T3 Code's and its updates keep merging, new text included.
 */

/**
 * GT reads no catalog for its source language, nor for a dialect it counts as the same, which "en"
 * is to "en-US". So T3 Code's English goes by one region and the reworded English by another.
 */
export const SOURCE_ENGLISH = "en-GB";
export const REWORDED_ENGLISH = "en-US";

export const catalogOf = (locale: string) =>
  locale === DEFAULT_LOCALE ? REWORDED_ENGLISH : locale;

type Rewrite = (text: string) => string;

const english: Rewrite = (text) =>
  text.replace(/\b(t|T)hread(s?)\b/g, (_, t, s) => `${t === "T" ? "S" : "s"}ession${s}`);

/** 세션 ends in a consonant and 스레드 does not, so the particle after it changes. */
const PARTICLES: Record<string, string> = {
  를: "을",
  가: "이",
  는: "은",
  와: "과",
  로: "으로",
  나: "이나",
  라: "이라",
  랑: "이랑",
};
const korean: Rewrite = (text) =>
  text.replace(
    /스레드(["'”’]?)([를가는와로나라랑]?)/g,
    (_, quote, particle) => `세션${quote}${PARTICLES[particle] ?? ""}`,
  );

/** Text that already said "session" for something else, and an id that is Codex's own. */
export const WHOLE: Record<string, { readonly en: string; readonly ko: string } | null> = {
  b194c0c461e28712: null,
  "9b1326a11cfe3308": {
    en: "No terminals for this session yet.",
    ko: "이 세션에는 아직 터미널이 없습니다.",
  },
  "6e389393e0a32fda": {
    en: "Your next message starts a fresh conversation",
    ko: "다음 메시지부터 새 대화가 시작됩니다",
  },
  "47d48991411b7be7": { en: "Keep the current conversation", ko: "현재 대화 유지" },
  cdba0f49a3696806: {
    en: "Start a fresh conversation; earlier messages stay visible",
    ko: "새 대화 시작. 이전 메시지는 계속 표시됨",
  },
  e02b499dff691cd8: {
    en: "One session, fresh conversation each run",
    ko: "세션 하나, 실행할 때마다 새 대화",
  },
  "407884d418462d6c": {
    en: "The first run starts a session with the workspace and model below. Later runs post there, each in a fresh conversation without earlier runs' context.",
    ko: "첫 실행에서 아래 작업 영역과 모델로 세션을 시작합니다. 이후 실행은 그 세션에 게시되며, 매번 이전 실행의 컨텍스트 없이 새 대화로 진행됩니다.",
  },
  a75a0689bcb3fae9: {
    en: "Each run starts a fresh conversation in this session, without earlier runs' context.",
    ko: "실행할 때마다 이 세션에서 이전 실행의 컨텍스트 없이 새 대화를 시작합니다.",
  },
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const mapValues = (record: Record<string, unknown>, change: (value: unknown) => unknown) =>
  Object.fromEntries(Object.entries(record).map(([key, value]) => [key, change(value)]));

/** GT's message tree: text, elements, and `[variable, format, branches]` nodes. */
function rewordContent(content: unknown, rewrite: Rewrite): unknown {
  if (typeof content === "string") return rewrite(content);
  if (!Array.isArray(content)) return rewordElement(content, rewrite);
  return content.map((node: unknown) => {
    if (!Array.isArray(node)) return rewordContent(node, rewrite);
    return node.map((part: unknown) =>
      isRecord(part) ? mapValues(part, (branch) => rewordContent(branch, rewrite)) : part,
    );
  });
}

function rewordElement(element: unknown, rewrite: Rewrite): unknown {
  if (!isRecord(element) || element.t === "code") return element;
  const next = { ...element };
  if ("c" in next) next.c = rewordContent(next.c, rewrite);
  if (isRecord(next.d) && isRecord(next.d.b)) {
    next.d = { ...next.d, b: mapValues(next.d.b, (branch) => rewordContent(branch, rewrite)) };
  }
  return next;
}

export function rewordCatalog(
  catalog: Record<string, unknown>,
  language: "en" | "ko",
): Record<string, unknown> {
  const rewrite = language === "en" ? english : korean;
  return Object.fromEntries(
    Object.entries(catalog).map(([key, message]) => {
      const whole = WHOLE[key];
      if (whole === null) return [key, message];
      return [key, whole?.[language] ?? rewordContent(message, rewrite)];
    }),
  );
}
