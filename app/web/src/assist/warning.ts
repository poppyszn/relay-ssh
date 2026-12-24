export interface Effect { text: string; danger: boolean; unknown: boolean }

/** The question in one line, as Reid asks it. Only for something that can't be taken back. */
export function warning(all: Effect[], production: boolean): string {
  const worst = all.find((e) => e.danger);
  if (!worst) return "";
  const text = /^(In|On) /.test(worst.text) ? worst.text : `This ${worst.text[0].toLowerCase()}${worst.text.slice(1)}`;
  return `${text}${production ? ", in production" : ""}. Allow?`;
}
