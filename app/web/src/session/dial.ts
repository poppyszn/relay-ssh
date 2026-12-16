// Reads a typed command just far enough to tell whether it opens another shell, here or elsewhere.
const TAKES_VALUE = "BbcDEeFIiJLlmOopPQRSWw";
const NO_SHELL = "fGNOQsTVW"; // runs in the background, prints something, or carries no terminal

/** The host a plain `ssh … host` goes to, or "" when it runs a command, is part of a pipe, or isn't ssh. */
export function dials(command: string): string {
  if (/[|;&<>`\n()]/.test(command)) return "";
  const [program, ...rest] = command.trim().split(/\s+/);
  if (!/^(.*\/)?ssh$/.test(program)) return "";
  let host = "";
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (!/^-./.test(arg)) {
      if (host) return ""; // a command to run there
      host = arg;
      continue;
    }
    if (arg === "--") continue;
    for (let k = 1; k < arg.length; k++) {
      if (NO_SHELL.includes(arg[k])) return "";
      if (TAKES_VALUE.includes(arg[k])) { if (k === arg.length - 1) i++; break; }
    }
  }
  return host.replace(/^ssh:\/\//, "").replace(/^['"]|['"]$/g, "").replace(/^.*@/, "");
}

/** Whether a command opens another bash or zsh on the same machine, usually as another user. */
export function switches(command: string): boolean {
  if (/[|;&<>`\n()]/.test(command)) return false;
  let words = command.trim().split(/\s+/);
  const next = () => (words[0] ?? "").replace(/^.*\//, "");
  if (next() === "exec") words.shift();
  if (next() === "sudo" || next() === "doas") {
    words.shift();
    let shell = false;
    while (/^-./.test(words[0] ?? "")) {
      const arg = words.shift()!;
      if (/^--(login|shell)$/.test(arg)) shell = true;
      if (arg.startsWith("--")) continue;
      for (let k = 1; k < arg.length; k++) {
        if ("is".includes(arg[k])) shell = true;
        else if ("CDghpRrTtUu".includes(arg[k])) { if (k === arg.length - 1) words.shift(); break; }
      }
    }
    if (!words.length) return shell;
    if (shell) return false; // a command run through that shell
  }
  const program = next();
  words = words.slice(1);
  if (program === "su") return !words.some((w) => /^(-[a-zA-Z]*c|--command)/.test(w));
  return /^(bash|zsh)$/.test(program) && words.every((w) => /^(-[il]+|--login)$/.test(w));
}

/** Whether a line ends the way shell prompts do. Questions such as "password:" and "(yes/no)?" don't. */
export const prompts = (line: string) => /[$#%>❯➜λ]$/.test(line.trim());
