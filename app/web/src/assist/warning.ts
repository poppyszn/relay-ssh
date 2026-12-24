import { count } from "../format";
export interface Effect { text: string; danger: boolean; unknown: boolean; count?: string } // count: a query for how many rows it is about

/** The same effect once its rows are counted: "Deletes 1,240 rows from orders where …". */
export function counted(e: Effect, n: number): Effect {
  const rows = `${count(n)} ${n === 1 ? "row" : "rows"}`;
  return { ...e, count: undefined, text: e.text.replace(/^(Deletes|Changes) (?:(every) row|rows) (in|from) /, (_, does, every, at) => `${does} ${every && n > 1 ? "all " : ""}${rows} ${at} `) };
}

/** The question in one line, as Reid asks it. Only for something that can't be taken back. */
export function warning(all: Effect[], production: boolean): string {
  const worst = all.find((e) => e.danger);
  if (!worst) return "";
  const text = /^(In|On) /.test(worst.text) ? worst.text : `This ${worst.text[0].toLowerCase()}${worst.text.slice(1)}`;
  return `${text}${production ? ", in production" : ""}. Allow?`;
}
