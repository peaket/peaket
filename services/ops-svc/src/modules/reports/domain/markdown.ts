// Markdown 파일에 값을 넣는 규칙. 원시 HTML이 들어가지 않게 막고 표 구분자를 깬다(ASVS 1.1.2·1.3.5).
export function cell(value: unknown): string {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
    .replaceAll('=', '&#61;')
    .replaceAll('|', '\\|')
    .replaceAll(/\r?\n/g, ' ');
}

/** 머리 줄과 행으로 표를 만든다. 첫 칸은 글, 나머지는 수로 보고 오른쪽에 붙인다 */
export function table(head: readonly string[], rows: readonly (readonly unknown[])[]): string[] {
  return [`| ${head.join(' | ')} |`, `|${head.map((_, i) => (i === 0 ? ' --- ' : ' ---: ')).join('|')}|`, ...rows.map((r) => `| ${r.map(cell).join(' | ')} |`), ''];
}

const KST = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul', dateStyle: 'short', timeStyle: 'medium' });
/** 한국 시각 'YYYY-MM-DD hh:mm:ss' */
export const kstText = (iso: string): string => KST.format(new Date(iso));

export const wonText = (n: number): string => `${n.toLocaleString('ko-KR')}원`;
export const countText = (n: number | undefined): string => (n === undefined ? '셀 수 없음' : n.toLocaleString('ko-KR'));
export const percentText = (ratio: number | undefined): string => (ratio === undefined ? '—' : `${(ratio * 100).toLocaleString('ko-KR', { maximumFractionDigits: 1 })}%`);
