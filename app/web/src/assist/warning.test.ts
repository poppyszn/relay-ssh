import { expect, test } from "vitest";
import { warning } from "./warning";

const e = (text: string, danger = true) => ({ text, danger, unknown: false });

test("Reid asks about what can't be taken back, and says when it is production", () => {
  expect(warning([e("Sends commits to the remote", false), e("Deletes build and everything in it: 2 files, 3 KB")], false)).toBe("This deletes build and everything in it: 2 files, 3 KB. Allow?");
  expect(warning([e("Deletes every row in orders")], true)).toBe("This deletes every row in orders, in production. Allow?");
  expect(warning([e("On web: Stops nginx")], false)).toBe("On web: Stops nginx. Allow?");
  expect(warning([e("Makes a commit", false)], true)).toBe("");
});
