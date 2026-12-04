// 수사기관 제출 파일(CSV) 읽기 — 시험 전용 도우미(F-03-8-ops 단위·통합 시험이 함께 쓴다).
// 모양의 근거는 docs/review/plans/F-03-8-ops.md §3.6(감독 결정 O-5 [가정]): UTF-8 BOM, 모든 칸 큰따옴표("는 ""), 쉼표, CRLF,
// 머리 여덟 줄 → 빈 줄 → 항목마다 구역 이름 줄(구역, 이름, 행 수, 정수) → 칸 이름 줄 → 행 → 빈 줄.
// 이 도우미는 구현을 가져오지 않는다(구현의 바이트를 따로 읽어 시험이 단언한다). 모양이 어긋나면 던져 시험이 실패한다.

/** 정본 §9 ④·ADR-0430 결정 6, 계획 §3.6 표의 구역 이름 → 칸 이름(이 차례, 이 글자) */
export const PLAN_SECTIONS: Readonly<Record<string, readonly string[]>> = {
  통신이용자정보: ['계정 ID', '성명', '전화', '이메일', '가입 시각', '비고'],
  '예매 내역': ['계정 ID', '주문 ID', '예매번호', '회차 ID', '상태', '금액(원)', '주문 시각'],
  '구매자 정보 — 예매자': ['계정 ID', '주문 ID', '예매번호', '예매자 성명', '예매자 전화'],
  '구매자 정보 — 결제': ['주문 ID', '결제 수단', '금액(원)', '상태', '승인 시각'],
  '관련 게시물': ['계정 ID', '후기 ID', '회차 ID', '본문', '상태', '작성 시각'],
  접속기록: ['계정 ID', '접속 시각', '접속 IP', '기기 정보'],
};

/** 자료 항목 → 파일 구역(BUYER_INFO는 둘) */
export const SECTIONS_OF_ITEM: Readonly<Record<string, readonly string[]>> = {
  SUBSCRIBER_INFO: ['통신이용자정보'],
  BOOKINGS: ['예매 내역'],
  BUYER_INFO: ['구매자 정보 — 예매자', '구매자 정보 — 결제'],
  POSTS: ['관련 게시물'],
  ACCESS_LOGS: ['접속기록'],
};

export interface SubmissionSection {
  readonly name: string;
  /** 구역 이름 줄의 '행 수' 값 */
  readonly declaredRows: number;
  readonly columns: readonly string[];
  readonly rows: readonly (readonly string[])[];
}

export interface ParsedSubmission {
  /** 첫 세 바이트가 UTF-8 BOM(EF BB BF)인가 */
  readonly bom: boolean;
  /** BOM을 뗀 글 */
  readonly text: string;
  /** 파일의 모든 줄(빈 줄은 ['']) */
  readonly lines: readonly (readonly string[])[];
  /** 머리 여덟 줄 */
  readonly header: readonly (readonly string[])[];
  /** 파일에 나온 차례대로의 구역 */
  readonly sections: readonly SubmissionSection[];
}

/** RFC 4180 꼴 CSV를 줄·칸으로 나눈다(줄 끝은 CRLF, 큰따옴표 안의 쉼표·"" 처리). 빈 줄은 [''] */
export function parseCsv(text: string): string[][] {
  const lines: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let i = 0;
  while (i < text.length) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i += 1;
        continue;
      }
      cell += c;
      i += 1;
      continue;
    }
    if (c === '"') {
      quoted = true;
      i += 1;
      continue;
    }
    if (c === ',') {
      row.push(cell);
      cell = '';
      i += 1;
      continue;
    }
    if (c === '\r' && text[i + 1] === '\n') {
      row.push(cell);
      lines.push(row);
      row = [];
      cell = '';
      i += 2;
      continue;
    }
    cell += c;
    i += 1;
  }
  if (quoted) throw new Error('닫히지 않은 큰따옴표가 있다');
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    lines.push(row);
  }
  return lines;
}

const isBlank = (l: readonly string[]): boolean => l.length === 1 && l[0] === '';

/** 제출 파일 바이트를 머리·구역으로 읽는다. 계획 §3.6 모양이 아니면 던진다 */
export function readSubmission(bytes: Uint8Array): ParsedSubmission {
  const bom = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bom ? bytes.subarray(3) : bytes);
  const lines = parseCsv(text);
  if (lines.length < 9) throw new Error(`제출 파일 줄이 머리 여덟 줄과 빈 줄보다 적다(${lines.length})`);
  const header = lines.slice(0, 8);
  if (!isBlank(lines[8]!)) throw new Error(`머리 여덟 줄 뒤가 빈 줄이 아니다: ${JSON.stringify(lines[8])}`);
  const sections: SubmissionSection[] = [];
  let i = 9;
  while (i < lines.length) {
    const head = lines[i]!;
    if (isBlank(head)) {
      i += 1;
      continue;
    }
    if (head[0] !== '구역' || head[2] !== '행 수' || head.length !== 4) throw new Error(`구역 이름 줄이 아니다: ${JSON.stringify(head)}`);
    const columns = lines[i + 1];
    if (!columns || isBlank(columns)) throw new Error(`구역 ${head[1]}에 칸 이름 줄이 없다`);
    const rows: string[][] = [];
    let j = i + 2;
    while (j < lines.length && !isBlank(lines[j]!)) {
      rows.push(lines[j]!);
      j += 1;
    }
    sections.push({ name: head[1]!, declaredRows: Number(head[3]), columns, rows });
    i = j;
  }
  return { bom, text, lines, header, sections };
}

/** 이름으로 구역 하나(없으면 던진다) */
export function sectionOf(s: ParsedSubmission, name: string): SubmissionSection {
  const found = s.sections.filter((x) => x.name === name);
  if (found.length !== 1) throw new Error(`구역 ${name}이 ${found.length}개다(구역: ${s.sections.map((x) => x.name).join(', ')})`);
  return found[0]!;
}

/** 구역의 한 칸 값 목록(칸 이름으로) */
export function columnOf(section: SubmissionSection, column: string): string[] {
  const at = section.columns.indexOf(column);
  if (at < 0) throw new Error(`구역 ${section.name}에 칸 ${column}이 없다`);
  return section.rows.map((r) => r[at] ?? '');
}

/** 머리 줄 이름 → 값 */
export function headerValue(s: ParsedSubmission, name: string): string | undefined {
  return s.header.find((r) => r[0] === name)?.[1];
}
