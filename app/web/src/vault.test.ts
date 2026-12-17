import { describe, expect, it } from "vitest";
import { asksPassword, asksRemotely, found, lastUsed, uses, type Entry } from "./vault";

const entry = (x: Partial<Entry>): Entry => ({ id: "1", name: "Ops", purpose: "", uses: [], remote: false, lastUsed: "0001-01-01T00:00:00Z", ...x });

describe("which lines ask for a password", () => {
  it.each(["me@10.0.0.1's password: ", "(me@web) Password: ", "[sudo] password for deploy: ", "Password:", "Enter password: ", "Password for user app: ", "Passwort: ", "[sudo: authenticate] Password: "])("%s", (l) => expect(asksPassword(l)).toBe(true));
  it.each(["Enter passphrase for key '/Users/me/.ssh/id_ed25519': ", "Verification code: ", "(me@web) One-time password (OATH) for me: ", "Password or OTP: ", "Duo passcode: ", "New password: ", "Retype new password: ", "Name: ", "Password + token: "])("not %s", (l) => expect(asksPassword(l)).toBe(false));
  it("needs a colon at the end when only words are there to go by", () => {
    expect(asksRemotely("[sudo] password for me: ")).toBe(true);
    expect(asksRemotely("the password was changed")).toBe(false);
  });
});

describe("entries in words", () => {
  it("says what they are for", () => {
    expect(uses(entry({ uses: [{ program: "ssh", targets: ["admin@10.0.0.1", "b", "c", "d"] }] }))).toBe("ssh on admin@10.0.0.1, b and 2 more");
    expect(uses(entry({ uses: [{ program: "sudo", targets: ["localhost"] }, { env: "PGPASSWORD", programs: ["psql", "pg_dump"] }] }))).toBe("sudo on this Mac · PGPASSWORD for psql and pg_dump");
  });
  it("says when they were last used", () => {
    const now = Date.parse("2026-12-17T12:00:00Z"), at = (t: string) => lastUsed(entry({ lastUsed: t }), now);
    expect(at("0001-01-01T00:00:00Z")).toBe("never used");
    expect(at("2026-12-17T11:59:40Z")).toBe("just now");
    expect(at("2026-12-17T11:00:00Z")).toBe("1 hour ago");
    expect(at("2026-12-14T11:00:00Z")).toBe("3 days ago");
  });
  it("finds them by any of it", () => {
    const all = [entry({ uses: [{ program: "ssh", targets: ["10.0.0.1"] }] }), entry({ name: "db", purpose: "ledger" })];
    expect(found(all, "10.0 ssh")).toEqual([all[0]]);
    expect(found(all, "LEDG")).toEqual([all[1]]);
  });
});
