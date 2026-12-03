// 통보 조치 결과서의 순수 규칙(LCH-160 잔여 G-11, control-tower §9 '게시물 차단 및 증적 생성', C-T16·C-T22).
// 정본에 결과서 서식이 없어 형식은 [가정]이다(ADR-0400 결정 5~7, 계획 docs/review/plans/F-07-11.md '잔여 2026-12-03'):
// CSV(UTF-8), 모든 칸을 큰따옴표로 감싸고 줄 끝은 CRLF, 칸은 TAKEDOWN_REPORT_HEADER 아홉. 행은 통보(접수)·통보 조치(ops 차단·철회)·게시물 조치(core 가림·복원).
// 기관 이름·요약·사유·게시물 본문·작성자는 싣지 않는다. 칸 값이 =·+·-·@·탭·CR·널로 시작하면 앞에 작은따옴표를 붙인다
// (openapi getOpsComplianceDocument 설명, docs/security/asvs/settlement.md 1.2.10과 같은 규칙).
import { createHash } from 'node:crypto';
import type { ComplianceAction } from './compliance-notice.js';

export const TAKEDOWN_REPORT_HEADER = ['구분', '통보 ID', '조치 ID', '조치 종류', '대상 게시물 ID', '조치 시각', '복원 시각', '처리자', '내용 지문'] as const;
/** 같은 내용 자동 숨김처럼 사람이 아닌 시스템이 한 조치의 처리자 */
export const TAKEDOWN_REPORT_SYSTEM_ACTOR = 'SYSTEM';

export interface TakedownReportInput {
  readonly notice: { readonly noticeId: string; readonly receivedAtMs: number };
  /** ops takedown_notice_action(차단·철회), 만든 차례 */
  readonly actions: readonly { readonly actionId: string; readonly action: ComplianceAction; readonly createdAtMs: number; readonly actorRef: string }[];
  /** core 통보 결과의 후기(NOTICE·SAME_CONTENT) */
  readonly reviews: readonly { readonly reviewId: string; readonly reason: 'NOTICE' | 'SAME_CONTENT'; readonly fingerprint: string; readonly hiddenAt: string; readonly restoredAt: string | null }[];
}

const FORMULA_LEAD = /^[=+\-@\t\r\0]/;
/** 글자 차례(코드 단위). 지역 규칙을 타지 않아 같은 입력이면 같은 차례다 */
const byCode = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** 칸 하나: 수식으로 읽힐 첫 글자에 작은따옴표를 붙이고, 큰따옴표를 두 번 쓴 뒤 큰따옴표로 감싼다 */
function cell(raw: string): string {
  const guarded = FORMULA_LEAD.test(raw) ? `'${raw}` : raw;
  return `"${guarded.replace(/"/g, '""')}"`;
}

/** 조치 결과서 CSV 바이트. 같은 입력이면 같은 바이트다(파일 SHA-256이 결과서의 해시가 된다) */
export function buildTakedownReportCsv(input: TakedownReportInput): Uint8Array {
  const iso = (ms: number): string => new Date(ms).toISOString();
  const rows: string[][] = [[...TAKEDOWN_REPORT_HEADER]];
  const noticeId = input.notice.noticeId;
  rows.push(['통보', noticeId, '', 'RECEIVED', '', iso(input.notice.receivedAtMs), '', '', '']);
  // 같은 시각이면 차단이 철회보다 앞이다(철회는 차단 뒤에만 된다). 그다음은 조치 ID 차례다
  const rank = (a: ComplianceAction): number => (a === 'TAKEDOWN' ? 0 : 1);
  const actions = [...input.actions].sort((a, b) => a.createdAtMs - b.createdAtMs || rank(a.action) - rank(b.action) || byCode(a.actionId, b.actionId));
  for (const a of actions) rows.push(['통보 조치', noticeId, a.actionId, a.action, '', iso(a.createdAtMs), '', a.actorRef, '']);
  // 통보로 가린 후기의 처리자는 그 통보를 차단한 관리 계정(마지막 TAKEDOWN), 같은 내용 자동 숨김은 SYSTEM이다
  const takedownActor = [...actions].reverse().find((a) => a.action === 'TAKEDOWN')?.actorRef ?? '';
  const reviews = [...input.reviews].sort((a, b) => byCode(a.hiddenAt, b.hiddenAt) || byCode(a.reviewId, b.reviewId));
  for (const r of reviews) {
    rows.push(['게시물 조치', noticeId, '', r.reason, r.reviewId, r.hiddenAt, r.restoredAt ?? '', r.reason === 'NOTICE' ? takedownActor : TAKEDOWN_REPORT_SYSTEM_ACTOR, r.fingerprint]);
  }
  return new TextEncoder().encode(`${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`);
}

/**
 * 결과서 문서 ID: SHA-256(씨앗)의 앞 16바이트에 UUID 버전 8·변형 비트를 맞춘 값.
 * 자동은 `takedown-report:{통보}:action:{조치}`, 다시 만들기는 `takedown-report:{통보}:{계정}:{Idempotency-Key}`라 같은 조치·같은 키의 재시도는 같은 문서다
 */
export function takedownReportDocumentId(seed: string): string {
  const b = Buffer.from(createHash('sha256').update(seed).digest().subarray(0, 16));
  b[6] = (b[6]! & 0x0f) | 0x80;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
