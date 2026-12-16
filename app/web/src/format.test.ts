import { expect, test } from "vitest";
import { base, duration, elapsed } from "./format";

test("durations", () => {
  expect([3, 40, 413, 9_960, 59_970, 108_000, 11_520_000].map(duration)).toEqual(["0.01s", "0.04s", "0.4s", "10.0s", "59s", "1m 48s", "3h 12m"]);
  expect(elapsed(161_900)).toBe("2m 41s");
  expect(elapsed(-300)).toBe("0s"); // the page's clock ticks once a second, so a start can be ahead of it
});
test("folder names", () => expect(["~", "~/src/api", "/", "/var/log/"].map(base)).toEqual(["~", "api", "/", "log"]));
