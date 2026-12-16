// Reads what ssh or aws says while signing in, to put a clearer question or explanation beside it. Any
// program can print these words, so they only ever change what is drawn. Answers need a key press.
export type Question = { kind: "host"; host: string; type: string; print: string } | { kind: "code" };

/** What the login is waiting for, if it is one of the things Relay has words for. `text` ends at the cursor. */
export function question(text: string): Question | undefined {
  const last = text.slice(text.trimEnd().lastIndexOf("\n") + 1).trim();
  if (/^Are you sure you want to continue connecting \(yes\/no(\/\[fingerprint\])?\)\?$/.test(last)) {
    // The newest one: a jump host may have asked the same before.
    const about = text.slice(text.lastIndexOf("The authenticity of host"));
    const host = /^The authenticity of host '([^']+)'/.exec(about)?.[1], key = /^(\S+) key fingerprint is:? (\S+?)\.?$/m.exec(about);
    return host && key ? { kind: "host", host: host.replace(/ \(.*\)$/, ""), type: key[1], print: key[2] } : undefined;
  }
  if (/(verification|one-time|authenticat\w+|security|2fa|mfa|totp|otp|duo)\b.*(code|passcode|password|token)\b.*:$/i.test(last) || /^(\(\S+\) )?(passcode|otp|mfa code|token)( \S+)*:$/i.test(last) || /MFA code for /.test(last)) return { kind: "code" };
}

export type Refusal = { why: "changed"; host: string; print: string } | { why: "login" | "signin" | "keys" | "reach" };
/** Why a login ended, from its last lines. */
export function refusal(text: string, aws: boolean): Refusal {
  if (aws) return { why: /aws sso login|sso session|token has expired|expiredtoken/i.test(text) ? "signin" : /unable to locate credentials/i.test(text) ? "keys" : "reach" };
  if (/REMOTE HOST IDENTIFICATION HAS CHANGED/.test(text)) {
    const host = /Host key for (\S+) has changed/.exec(text)?.[1] ?? "", print = /^((?:SHA256|MD5):\S+?)\.?$/m.exec(text)?.[1] ?? "";
    return { why: "changed", host: /^[\w.:[\]-]+$/.test(host) && !host.startsWith("-") ? host : "", print };
  }
  return { why: /permission denied|too many authentication failures/i.test(text) ? "login" : "reach" };
}

/** Whether a fingerprint from elsewhere is the one shown. People paste it with or without its name and padding. */
export function sameKey(pasted: string, print: string): boolean {
  const bare = (s: string) => s.trim().replace(/^.*?(SHA256:|MD5:)/, "$1").split(/\s/)[0].replace(/^SHA256:/, "").replace(/[=.]+$/, "");
  return bare(pasted).length > 20 && bare(pasted) === bare(print);
}
