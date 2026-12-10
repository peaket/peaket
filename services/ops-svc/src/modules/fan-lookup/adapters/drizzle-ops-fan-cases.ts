// 팬 조회(SCR-066, F-06-5)의 문의·건 읽기. ops DB cs_case에 계정 칸이 없어 core 문의 ID(cs_case.target_ref)와
// verification_case.account_id로 그 계정의 건을 가른다. cs_case와 verification_case를 읽기만 한다.
// 조사 소명(APPEAL·FRAUD_OBJECTION_COMPENSATION)과 신고자 건(CONTENT_REPORT)은 역할과 상관없이 빼고,
// CS 담당자에게는 정산 건 가운데 정산 이의만 준다(fan-lookup 메모리 원천과 같은 규칙).
import type { Database } from '@peaket/platform';
import { dueStateOf, WeekendHolidayCalendar, type BusinessCalendar } from '../../cases/index.js';
import { pageOf, sortKey, type FanActor, type FanCase, type FanPage } from '../domain/fan-lookup.js';
import type { FanCaseSource, PageQuery } from '../domain/ports.js';
import type { FanInquiries, FanInquiryRef } from './http-core-fan-inquiries.js';

const NEVER_SHOWN_KINDS: ReadonlySet<string> = new Set(['APPEAL', 'FRAUD_OBJECTION_COMPENSATION', 'CONTENT_REPORT']);
const CS_HIDDEN_KINDS: ReadonlySet<string> = new Set([
  'SELLER_KYC_REQUIRED',
  'PAYOUT_ERROR',
  'PAYOUT_FAILED',
  'PAYOUT_DELAYED',
  'PORTONE_PAYOUT_EXECUTION',
  'PORTONE_LEDGER_MISMATCH',
  'PG_BALANCE_MISMATCH',
]);

interface Row {
  id: string;
  kind: string;
  target_ref: string;
  status: string;
  category: string;
  progress_due_at: Date | string | null;
  result_due_at: Date | string | null;
  assignee: string | null;
  version: string | number;
  created_at: Date | string;
  resolved_at: Date | string | null;
  result_note: string | null;
}

const msOf = (v: Date | string | null): number | null => (v === null ? null : new Date(v).getTime());
const isoOf = (v: Date | string | null): string | undefined => (v === null ? undefined : new Date(v).toISOString());
const caseKey = (c: FanCase): string => sortKey(c.createdAt, c.caseId);

export interface OpsFanCasesDeps {
  readonly database: Database;
  readonly inquiries: FanInquiries;
  readonly calendar?: BusinessCalendar;
  readonly now: () => number;
}

export class DrizzleOpsFanCases implements FanCaseSource {
  constructor(private readonly d: OpsFanCasesDeps) {}

  async page(accountIds: readonly string[], actor: FanActor, q: PageQuery): Promise<FanPage<FanCase>> {
    if (accountIds.length === 0) return { items: [], nextCursor: null };
    const refs = await this.#inquiriesOf(accountIds);
    const rows = await this.#rowsOf(refs.map((r) => r.inquiryId), accountIds);
    const cs = actor.role === 'cs_agent' || actor.role === 'cs_lead';
    const items = rows
      .filter((r) => !NEVER_SHOWN_KINDS.has(r.kind) && !(cs && CS_HIDDEN_KINDS.has(r.kind)))
      .map((r) => this.#caseOf(r))
      .sort((a, b) => (caseKey(a) < caseKey(b) ? 1 : -1));
    return pageOf(items, caseKey, q.after, q.limit);
  }

  /** 본인 확인을 요청한 문의·건(계정 문의 유형 ACCOUNT, 추가 검증 이의). 대기 참여 탭의 입구다 */
  async selfRequestCaseIds(accountIds: readonly string[]): Promise<readonly string[]> {
    if (accountIds.length === 0) return [];
    const refs = await this.#inquiriesOf(accountIds);
    const accountInquiryIds = new Set(refs.filter((r) => r.category === 'ACCOUNT' && r.status !== 'CLOSED').map((r) => r.inquiryId));
    const rows = await this.#rowsOf([...accountInquiryIds], accountIds);
    return rows.filter((r) => r.kind === 'VERIFICATION_APPEAL' || (r.kind === 'INQUIRY' && accountInquiryIds.has(r.target_ref))).map((r) => r.id);
  }

  async #inquiriesOf(accountIds: readonly string[]): Promise<readonly FanInquiryRef[]> {
    // 계정마다 따로 await하면 계정 수만큼 순차 왕복이 된다. Promise.all은 입력 순서대로 결과를 돌려주므로
    // 같은 문의가 두 계정에 걸쳐 있어도 예전처럼 앞 계정의 값이 먼저 들어간다.
    const pages = await Promise.all(accountIds.map((id) => this.d.inquiries.list(id)));
    const out = new Map<string, FanInquiryRef>();
    for (const refs of pages) {
      for (const ref of refs) out.set(ref.inquiryId, ref);
    }
    return [...out.values()];
  }

  async #rowsOf(inquiryIds: readonly string[], accountIds: readonly string[]): Promise<Row[]> {
    if (inquiryIds.length === 0 && accountIds.length === 0) return [];
    const rows = await this.d.database.pool.query(
      `select c.id, c.kind, c.target_ref, c.status, c.category, c.progress_due_at, c.result_due_at, c.assignee, c.version, c.created_at, c.resolved_at, c.result_note
       from cs_case c
       left join verification_case v on v.case_id = c.id
       where (c.kind in ('INQUIRY', 'DISPUTE', 'MINOR_CONTRACT_CANCEL') and c.target_ref = any($1::text[]))
          or (c.kind = 'VERIFICATION_APPEAL' and v.account_id = any($2::uuid[]))
       order by c.created_at desc, c.id desc`,
      [inquiryIds, accountIds],
    );
    return rows.rows as Row[];
  }

  #caseOf(r: Row): FanCase {
    const nowMs = this.d.now();
    const progressDueAtMs = msOf(r.progress_due_at);
    const resultDueAtMs = msOf(r.result_due_at);
    const status = r.status === 'OPEN' || r.status === 'IN_PROGRESS' || r.status === 'RESOLVED' ? r.status : 'OPEN';
    const created = new Date(r.created_at).toISOString();
    const resolvedAt = isoOf(r.resolved_at);
    return {
      caseId: r.id,
      kind: r.kind,
      targetRef: r.target_ref,
      ...(progressDueAtMs !== null ? { progressDueAt: new Date(progressDueAtMs).toISOString() } : {}),
      ...(resultDueAtMs !== null ? { resultDueAt: new Date(resultDueAtMs).toISOString() } : {}),
      status,
      category: r.category,
      assignee: r.assignee,
      version: Number(r.version),
      dueState: dueStateOf({ progressDueAtMs, resultDueAtMs, status }, nowMs, this.d.calendar ?? WEEKEND_ONLY),
      createdAt: created,
      ...(resolvedAt !== undefined ? { resolvedAt } : {}),
      resultNote: r.result_note,
    };
  }
}

/** 달력이 없는 시험 조립은 주말만 뺀다(cases 기본과 같은 닫힌 쪽) */
const WEEKEND_ONLY: BusinessCalendar = new WeekendHolidayCalendar();
