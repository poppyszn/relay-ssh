// Reads a typed command just far enough to tell whether it opens a shell on another machine.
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

/** Whether a line ends the way shell prompts do. Questions such as "password:" and "(yes/no)?" don't. */
export const prompts = (line: string) => /[$#%>❯➜λ]$/.test(line.trim());
