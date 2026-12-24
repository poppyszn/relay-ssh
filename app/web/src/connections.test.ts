import { expect, test } from "vitest";
import { blank, groups, needs, vaultLine } from "./connections";

const c = (name: string, folder: string, more = {}) => ({ ...blank(), id: name, name, folder, ...more });
const all = [c("web-10", "Prod"), c("web-9", "Prod", { host: "10.0.0.9" }), c("home", ""), c("k8s", "Dev", { protocol: "command", command: "x" })];
const shape = (text: string, folded = {}) => groups(all, text, folded).map((g) => `${g.name}${g.folded ? "*" : ""}: ${g.list.map((x) => x.name)}`);

test("grouped by folder, numbers in order", () => expect(shape("")).toEqual(["No folder: home", "Dev: k8s", "Prod: web-9,web-10"]));
test("searching matches every word anywhere, and opens folders", () => {
  expect(shape("", { Prod: true })[2]).toBe("Prod*: web-9,web-10");
  expect(shape("prod 0.9", { Prod: true })).toEqual(["Prod: web-9"]);
  expect(shape("command")).toEqual(["Dev: k8s"]);
});
test("what a connection needs installed", () => {
  expect(needs(blank("ssm"))).toEqual(["aws", "session-manager-plugin"]);
  expect(needs({ ...blank("command"), command: "FOO=1 tsh ssh x" })).toEqual(["tsh"]);
  expect(needs({ ...blank("command"), command: "$(x) y" })).toEqual([]);
  expect(needs(blank())).toEqual([]);
  expect(needs(blank("postgres"))).toEqual(["psql"]);
  expect(needs({ ...blank("tunnel"), instance: "i-1" })).toEqual(["aws", "session-manager-plugin"]);
  expect(needs({ ...blank("tunnel"), command: "./tunnel.sh" })).toEqual([]);
});
test("the aws-vault setting", () => {
  expect(vaultLine({ name: "role", keyless: "base", mfa: false })).toBe("credential_process = aws-vault export --format=json base");
  expect(vaultLine({ name: "a b", keyless: "a b", mfa: true })).toBe('credential_process = aws-vault --prompt=osascript export --format=json "a b"');
});
