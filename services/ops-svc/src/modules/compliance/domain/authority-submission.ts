// 수사기관·신고기관 제출 파일(CSV)의 순수 규칙(F-03-8-ops, control-tower §9 '자료 추출·제출 승인' ④, ADR-0430 결정 6,
// 계획 docs/review/plans/F-03-8-ops.md §3.6, 감독 결정 O-5·O-6).
// 정본은 'CSV, 머리에 요청 ID·항목·기간·이용 제한 문구, 수식 정화'까지 정했고 나머지 모양은 [가정]이다:
// UTF-8 BOM, 모든 칸 큰따옴표·CRLF·수식 첫 글자 정화(csv-cell.ts, 조치 결과서와 같은 규칙), 머리 여덟 줄 → 빈 줄 →
// 항목마다(요청 차례, 구매자 정보는 두 구역) 구역 이름 줄 → 칸 이름 줄 → 행 → 빈 줄. 시각은 KST ISO 8601.
// 칸은 AUTHORITY_SUBMISSION_SECTIONS뿐이다(위험 점수·봇 라벨·TLS 지문·연결 그래프·행동 요약·조사관 의견·카드·가상계좌·결제 키·경로는 없다, ADR-0173 결정 6).
import type { AuthorityRow } from './authority-extract.js';
import { csvCell } from './csv-cell.js';
import type { DataItemKind, DataRequestRecord } from './data-request.js';

/**
 * 파일 머리 8줄의 이용 제한·안전조치 요청 문구(정본 §9 ④, 개인정보 보호법 제18조 제5항).
 * 글은 [가정]이고 법률 검토(wbs 7.4.1)가 바꿀 수 있다.
 */
export const AUTHORITY_USE_LIMIT_NOTICE =
  '이 파일의 개인정보는 개인정보 보호법 제18조 제5항에 따라 요청서에 적은 목적 밖으로 이용하거나 다른 사람에게 제공할 수 없습니다. ' +
  '받는 기관은 이 파일을 잃어버리거나 새어 나가지 않게 안전성 확보에 필요한 조치를 해 주시고, 목적을 이룬 뒤에는 지체 없이 파기해 주십시오.';

/** 구역 이름 → 칸 이름(이 차례, 이 글자) */
export const AUTHORITY_SUBMISSION_SECTIONS = {
  통신이용자정보: ['계정 ID', '성명', '전화', '이메일', '가입 시각', '비고'],
  '예매 내역': ['계정 ID', '주문 ID', '예매번호', '회차 ID', '상태', '금액(원)', '주문 시각'],
  '구매자 정보 — 예매자': ['계정 ID', '주문 ID', '예매번호', '예매자 성명', '예매자 전화'],
  '구매자 정보 — 결제': ['주문 ID', '결제 수단', '금액(원)', '상태', '승인 시각'],
  '관련 게시물': ['계정 ID', '후기 ID', '회차 ID', '본문', '상태', '작성 시각'],
  접속기록: ['계정 ID', '접속 시각', '접속 IP', '기기 정보'],
} as const satisfies Readonly<Record<string, readonly string[]>>;

type SectionName = keyof typeof AUTHORITY_SUBMISSION_SECTIONS;

/** 구역 하나와 그 구역에 드는 행 꼬리표 */
interface SectionSpec {
  readonly name: SectionName;
  readonly kind: AuthorityRow['kind'];
}

const KST_OFFSET_MS = 9 * 3_600_000;
/** KST ISO 8601(밀리초, +09:00) */
const kst = (ms: number): string => `${new Date(ms + KST_OFFSET_MS).toISOString().slice(0, -1)}+09:00`;
const kstOrBlank = (ms: number | null): string => (ms === null ? '' : kst(ms));
const NOT_SAVED = '저장하지 않음';

/** 행 → 칸 값(구역의 칸 이름 차례) */
const cellsOf = (row: AuthorityRow): readonly string[] => {
  switch (row.kind) {
    case 'SUBSCRIBER_INFO':
      // 성명은 저장된 예매자 성명. 없으면 빈 칸과 비고 '저장하지 않음'(정본 §9 ⓒ)
      return [row.accountId, row.savedBookerName, row.phone, row.email, kst(row.joinedAtMs), row.savedBookerName === '' ? NOT_SAVED : ''];
    case 'BOOKINGS':
      return [row.accountId, row.orderId, row.bookingNo, row.eventId, row.status, String(row.amountKrw), kst(row.orderedAtMs)];
    case 'BUYER':
      return [row.accountId, row.orderId, row.bookingNo, row.buyerName, row.buyerPhone];
    case 'PAYMENT_META':
      return [row.orderId, row.method, String(row.amountKrw), row.status, kstOrBlank(row.approvedAtMs)];
    case 'POSTS':
      return [row.accountId, row.reviewId, row.eventId, row.body, row.status, kst(row.createdAtMs)];
    case 'ACCESS_LOGS':
      return [row.accountId, kst(row.atMs), row.clientIp, row.userAgent];
  }
};

/** 자료 항목 → 파일 구역(구매자 정보는 예매자 칸·결제 메타 둘) */
const SECTIONS_OF_ITEM: Readonly<Record<DataItemKind, readonly SectionSpec[]>> = {
  SUBSCRIBER_INFO: [{ name: '통신이용자정보', kind: 'SUBSCRIBER_INFO' }],
  BOOKINGS: [{ name: '예매 내역', kind: 'BOOKINGS' }],
  BUYER_INFO: [
    { name: '구매자 정보 — 예매자', kind: 'BUYER' },
    { name: '구매자 정보 — 결제', kind: 'PAYMENT_META' },
  ],
  POSTS: [{ name: '관련 게시물', kind: 'POSTS' }],
  ACCESS_LOGS: [{ name: '접속기록', kind: 'ACCESS_LOGS' }],
};

export interface AuthoritySubmissionInput {
  readonly request: DataRequestRecord;
  /** 승인된 항목(요청 차례가 구역 차례다) */
  readonly items: readonly DataItemKind[];
  /** 유효 기간(요청서 ∩ 추출) */
  readonly periodFromMs?: number;
  readonly periodToMs?: number;
  readonly generatedAtMs: number;
  /** 계정으로 잇지 못한 대상자 수(값은 싣지 않는다) */
  readonly unresolvedSubjects: number;
  readonly rows: readonly AuthorityRow[];
}

const BOM = new Uint8Array([0xef, 0xbb, 0xbf]);

/** 제출 파일 CSV 바이트. 같은 입력이면 같은 바이트다(파일 SHA-256이 제출 기록과 맞춰 보는 값이다) */
export function buildAuthoritySubmissionCsv(input: AuthoritySubmissionInput): Uint8Array {
  const periodEnd = (ms: number | undefined): string => (ms === undefined ? '지정 없음' : kst(ms));
  const lines: (readonly string[])[] = [
    ['PEAKET 수사기관·신고기관 제출 자료', ''],
    ['요청 ID', input.request.requestId],
    ['요청 종류', input.request.kind],
    ['항목', input.items.join(' · ')],
    ['기간', `${periodEnd(input.periodFromMs)} ~ ${periodEnd(input.periodToMs)}`],
    ['만든 시각', kst(input.generatedAtMs)],
    ['찾지 못한 대상자 수', String(input.unresolvedSubjects)],
    ['이용 제한·안전조치 요청', AUTHORITY_USE_LIMIT_NOTICE],
    [],
  ];
  for (const item of input.items) {
    for (const section of SECTIONS_OF_ITEM[item]) {
      const rows = input.rows.filter((r) => r.kind === section.kind);
      lines.push(['구역', section.name, '행 수', String(rows.length)]);
      lines.push(AUTHORITY_SUBMISSION_SECTIONS[section.name]);
      for (const row of rows) lines.push(cellsOf(row));
      lines.push([]);
    }
  }
  const text = lines.map((cells) => cells.map(csvCell).join(',')).join('\r\n');
  const body = new TextEncoder().encode(`${text}\r\n`);
  const out = new Uint8Array(BOM.length + body.length);
  out.set(BOM, 0);
  out.set(body, BOM.length);
  return out;
}
