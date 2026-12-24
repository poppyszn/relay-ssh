import { expect, test } from "vitest";
import { counted, warning } from "./warning";

const e = (text: string, danger = true) => ({ text, danger, unknown: false });

test("Reid asks about what can't be taken back, and says when it is production", () => {
  expect(warning([e("Sends commits to the remote", false), e("Deletes build and everything in it: 2 files, 3 KB")], false)).toBe("This deletes build and everything in it: 2 files, 3 KB. Allow?");
  expect(warning([e("Deletes every row in orders")], true)).toBe("This deletes every row in orders, in production. Allow?");
  expect(warning([e("On web: Stops nginx")], false)).toBe("On web: Stops nginx. Allow?");
  expect(warning([e("Makes a commit", false)], true)).toBe("");
});

test("counted rows are said in the same sentence", () => {
  const says = (text: string, n: number) => counted(e(text), n).text;
  expect(says("Deletes rows from orders where paid = false, in the database shop", 1240)).toBe("Deletes 1,240 rows from orders where paid = false, in the database shop");
  expect(says("Deletes every row in orders", 3720)).toBe("Deletes all 3,720 rows in orders");
  expect(says("Changes rows in users where id = 3", 1)).toBe("Changes 1 row in users where id = 3");
  expect(says("Changes every row in users", 0)).toBe("Changes 0 rows in users");
});
