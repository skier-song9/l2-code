import { describe, expect, it } from "vite-plus/test";

import { rewordCatalog, WHOLE } from "./sessionWording";
import en from "./translations/en.json";
import ko from "./translations/ko.json";

describe("rewordCatalog", () => {
  it("fits the Korean particle to the new word", () => {
    const reworded = rewordCatalog(
      { a: '스레드를 옮기면 스레드가 "이 스레드"로 바뀝니다. 스레드에서' },
      "ko",
    );
    expect(reworded.a).toBe('세션을 옮기면 세션이 "이 세션"으로 바뀝니다. 세션에서');
  });

  it("keeps variable names and code, which GT and the user read as they are", () => {
    const message = [
      ["threads", "plural", { one: [["threads"], " thread"], other: [["threads"], " threads"] }],
      { t: "code", i: 1, c: "t3 thread" },
      { t: "span", i: 2, c: "Threads" },
    ];
    expect(rewordCatalog({ message }, "en").message).toEqual([
      ["threads", "plural", { one: [["threads"], " session"], other: [["threads"], " sessions"] }],
      { t: "code", i: 1, c: "t3 thread" },
      { t: "span", i: 2, c: "Sessions" },
    ]);
  });

  it("rewrites only messages T3 Code still has", () => {
    // A key is the hash of the English, so an upstream edit to it drops the override unseen.
    expect(Object.keys(WHOLE).filter((key) => !(key in en))).toEqual([]);
  });

  it("leaves one message saying thread: the id OpenAI asks for", () => {
    const left = (catalog: Record<string, unknown>, word: RegExp) =>
      Object.entries(catalog).flatMap(([key, message]) =>
        // Variables keep their names, so only text with a space or the Korean word counts.
        word.test(JSON.stringify(message)) ? [key] : [],
      );
    expect(left(rewordCatalog(ko, "ko"), /스레드/)).toEqual(["b194c0c461e28712"]);
    expect(
      left(rewordCatalog(en, "en"), /\bthreads? |[ "]threads?[.?…]| threads?"|Thread/),
    ).toEqual(["b194c0c461e28712"]);
  });
});
