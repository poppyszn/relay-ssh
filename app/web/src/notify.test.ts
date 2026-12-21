import { describe, expect, test } from "vitest";
import { NOTIFY_AFTER, shouldNotify } from "./notify";

describe("background notifications", () => {
  test("a long success notifies, a quick one doesn't", () => {
    expect(shouldNotify({ duration: NOTIFY_AFTER - 1, exitCode: 0 })).toBe(false);
    expect(shouldNotify({ duration: NOTIFY_AFTER, exitCode: 0 })).toBe(true);
    expect(shouldNotify({ duration: 30_000, exitCode: null })).toBe(true);
  });
  test("a failure notifies, except one stopped by the user", () => {
    expect(shouldNotify({ duration: 1, exitCode: 1 })).toBe(true);
    expect(shouldNotify({ duration: 200, exitCode: 127 })).toBe(true);
    expect(shouldNotify({ duration: 200, exitCode: 130 })).toBe(false);
  });
});
