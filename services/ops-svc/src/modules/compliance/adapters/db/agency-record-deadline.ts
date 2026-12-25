// 기관이 보낸 원본, 기관에 낸 파일, 대상자 값의 보존 끝(ADR-0579). r은 data_request, l은 그 provision_ledger, n은 takedown_notice다.
import { sql } from 'drizzle-orm';
import { yearsAfter } from './legal-record-purger.js';

const KEEP_YEARS = 3;

/** 신고기관 공문 요청(REPORT)은 처리한 때(제출했으면 낸 때, 거부했으면 마지막으로 고친 때)부터 3년, 나머지는 대장의 기한이고 없으면 요청의 기한이다 */
export const requestDeadline = sql`case when r.kind = 'REPORT' then ${yearsAfter(sql`coalesce(r.submitted_at, r.updated_at)`, KEEP_YEARS)} else coalesce(l.retain_until, r.retain_until) end`;

/** 게시물 통보는 가린 조치를 철회한 때부터 3년. 철회하지 않았으면 기한이 없다 */
export const noticeDeadline = yearsAfter(sql`n.withdrawn_at`, KEEP_YEARS);
