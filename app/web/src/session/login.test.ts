import { expect, test } from "vitest";
import { question, refusal, sameKey } from "./login";

const unknown = (host: string, key: string) => `The authenticity of host '${host}' can't be established.
ED25519 key fingerprint is ${key}.
This key is not known by any other names.
Are you sure you want to continue connecting (yes/no/[fingerprint])? `;

test("an unknown host key, the newest one, and only while it is being asked", () => {
  const both = unknown("jump (10.0.0.1)", "SHA256:aaa") + "yes\nWarning: added.\n" + unknown("[db]:2222 ([10.0.0.2]:2222)", "SHA256:b/b+b");
  expect(question(both)).toEqual({ kind: "host", host: "[db]:2222", type: "ED25519", print: "SHA256:b/b+b" });
  expect(question(unknown("a", "SHA256:x").replace("is SHA", "is: SHA"))).toMatchObject({ print: "SHA256:x" });
  expect(question(unknown("a", "SHA256:x") + "yes")).toBeUndefined();
  expect(question(unknown("a", "SHA256:x") + "yes\nme@a's password: ")).toBeUndefined();
});
test("one-time codes, but not passwords", () => {
  for (const t of ["(ops@10.0.0.1) Verification code: ", "One-time password (OATH) for `x': ", "Enter MFA code for arn:aws:iam::1:mfa/me: ", "Passcode or option (1-3): ", "(me@x) Duo passcode: "]) expect([t, question("hello\n" + t)]).toEqual([t, { kind: "code" }]);
  for (const t of ["me@host's password: ", "(me@host) Password: ", "Enter passphrase for key '/a/b': ", "$ ", "", "the verification code was: sent\n$ "]) expect([t, question(t)]).toEqual([t, undefined]);
});
test("why a login ended", () => {
  const changed = `@    WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!     @
The fingerprint for the ED25519 key sent by the remote host is
SHA256:m5Yx1.
Offending ED25519 key in /Users/me/.ssh/known_hosts:3
Host key for [db]:2222 has changed and you have requested strict checking.
Host key verification failed.`;
  expect(refusal(changed, false)).toEqual({ why: "changed", host: "[db]:2222", print: "SHA256:m5Yx1" });
  expect(refusal(changed.replace("[db]:2222", "x;rm"), false)).toMatchObject({ host: "" });
  expect(refusal("me@x: Permission denied (publickey).", false)).toEqual({ why: "login" });
  expect(refusal("ssh: connect to host x port 22: Operation timed out", false)).toEqual({ why: "reach" });
  expect(refusal("Error loading SSO Token: Token for prod does not exist. Run aws sso login", true)).toEqual({ why: "signin" });
  expect(refusal("Unable to locate credentials. You can configure", true)).toEqual({ why: "keys" });
  expect(refusal("An error occurred (TargetNotConnected)", true)).toEqual({ why: "reach" });
});
test("comparing fingerprints", () => {
  const k = "SHA256:q8Tz4m1v0bXcW9pK2eR7nJ5yL3hA6dF0sG4uI8oP1kE";
  for (const p of [k, k.slice(7), ` ${k}= `, `256 ${k} root@db (ED25519)`]) expect(sameKey(p, k)).toBe(true);
  for (const p of ["", "SHA256:", k.slice(0, 30), k.toLowerCase()]) expect(sameKey(p, k)).toBe(false);
});
