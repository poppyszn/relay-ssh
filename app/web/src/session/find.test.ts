import { expect, test } from "vitest";
import { pattern, search } from "./find";
import type { Rec } from "./recorder";

const rec = (command: string, ...texts: string[]) => ({ command, pieces: texts.map((text) => ({ text, runs: [], lines: 1 })) }) as unknown as Rec;
const find = (text: string, o = {}) => search([rec("ls a.b", "axb\nA.B", "a.b")], ["live a.b"], pattern({ text, matchCase: false, regex: false, ...o })!).map((m) => [m.rec ? "rec" : "live", m.piece, m.start, m.end]);

test("plain text is taken literally, in any case, everywhere", () => expect(find("a.b")).toEqual([["rec", -1, 3, 6], ["rec", 0, 4, 7], ["rec", 1, 0, 3], ["live", 0, 5, 8]]));
test("match case", () => expect(find("A.B", { matchCase: true })).toEqual([["rec", 0, 4, 7]]));
test("regular expressions, also ones that match nothing at all", () => {
  expect(find("a.b", { regex: true })).toHaveLength(5);
  expect(find("z*", { regex: true })).toEqual([]);
});
test("an unfinished expression is not an error", () => expect(pattern({ text: "(", matchCase: false, regex: true })).toBeUndefined());
