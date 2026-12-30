// CSV 글 만들기(docs/api/guidelines.md §9): RFC 4180 따옴표, 수식으로 읽힐 첫 글자는 앞에 작은따옴표.

export function csvCell(v: string): string {
  const guarded = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(guarded) ? `"${guarded.replaceAll('"', '""')}"` : guarded;
}

export const csvText = (rows: readonly (readonly string[])[]): string => `${rows.map((cells) => cells.map(csvCell).join(',')).join('\r\n')}\r\n`;
