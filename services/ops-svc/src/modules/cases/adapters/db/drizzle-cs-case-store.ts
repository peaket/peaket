// CS 처리함 건의 PostgreSQL 구현(ops 0000·0030·0032, docs/data.md cs_case·cs_case_request).
// 열린 (kind, target_ref) 하나는 부분 유일 인덱스 cs_case_open_split_key가(공제 차액과 조정 제안은 뺀다), 같은 eventKey 한 번은 cs_case_request 기본 키가 지킨다(ADR-0364 결정 4).
// next_due_at은 두 기한 중 이른 것의 생성 열('infinity' 포함)이라 앱은 읽지 않고 두 기한에서 다시 센다. 갱신은 판(version) 조건부이고 감사를 같은 트랜잭션에 쓴다.
// 추가 검증 이의(F-06-7, ops 0031, docs/data.md verification_case·cs_case_dispatch·§5.1 'CS 처리함 보낼 호출' 행):
// 건을 처음 열 때 같은 트랜잭션에 이의 행과 보낼 호출 둘을 넣고, 결정은 건 해결·이의 결과·보낼 호출·감사·멱등 기록을 한 트랜잭션에 쓴다.
// 보낼 호출은 앱 시계 값($now)으로 FOR UPDATE SKIP LOCKED로 잡고 claimed_until을 30초 [가정] 뒤로 둔다(DB now()를 쓰지 않는다).
// 소명(APPEAL, ops 0058, ADR-0415): 건을 처음 여는 트랜잭션에 ACCOUNT_HOLD_OPEN(연 때의 판), 해결하는 갱신 트랜잭션에 ACCOUNT_HOLD_CLOSE(해결한 판)를 넣는다.
// 계정은 appeal_account(소명 ID → 계정)에서 읽고, 링크를 적을 때 그 소명 건에서 링크를 기다리던 호출을 지금으로 당긴다.
import { Inject, Injectable } from '@nestjs/common';
import { DATABASE, IdempotencyStore, ProblemError, systemClock, type Database, type DbTransaction } from '@peaket/platform';
import { sql, type SQL } from 'drizzle-orm';
import { appendAuditIn, type AuditRecord } from '../../../audit/index.js';
import { HANDOVER_KEY_PATTERN, flaggedCaseIdOfKey, handoverEventKey, type AbuseHandoverStore, type HandoverWrite } from '../../domain/abuse-handover.js';
import type { AppealResultStore, AppealSource, AppealVerdict, UnreportedAppeal } from '../../domain/appeal-result.js';
import { opensOwnCase } from '../../domain/cs-case.js';
import type { CsCase, CsCaseKind, CsCaseListQuery, CsCaseOpenInput, CsCaseReceiveResult, CsCaseStatus, CsCaseStore } from '../../domain/cs-case.js';
import {
  APPEAL_ACCOUNT_MISSING,
  APPEAL_KIND,
  VERIFICATION_APPEAL_KIND,
  type AppealContent,
  type AppealDecisionResult,
  type AppealDecisionWrite,
  type AppealOutcome,
  type BlockListChange,
  type CsAppealStore,
  type CsCaseDispatchRow,
  type DispatchCall,
  type DispatchState,
  type VerificationCase,
  type VerificationCaseStatus,
} from '../../domain/verification-appeal.js';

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
  result_note: string | null;
  resolved_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
  due_soon_alerted_for: Date | string | null;
  overdue_alerted_for: Date | string | null;
  detail: string | null;
}

const COLUMNS = sql`id, kind, target_ref, status, category, progress_due_at, result_due_at, assignee, version, result_note, resolved_at, created_at, updated_at, due_soon_alerted_for, overdue_alerted_for, detail`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const msOf = (v: Date | string | null): number | null => (v === null ? null : new Date(v).getTime());
const toCase = (r: Row): CsCase => ({
  caseId: r.id,
  kind: r.kind as CsCaseKind,
  targetRef: r.target_ref,
  status: r.status as CsCaseStatus,
  createdAtMs: new Date(r.created_at).getTime(),
  category: r.category,
  progressDueAtMs: msOf(r.progress_due_at),
  resultDueAtMs: msOf(r.result_due_at),
  assignee: r.assignee,
  version: Number(r.version),
  resultNote: r.result_note,
  resolvedAtMs: msOf(r.resolved_at),
  updatedAtMs: new Date(r.updated_at).getTime(),
  dueSoonAlertedForMs: msOf(r.due_soon_alerted_for),
  overdueAlertedForMs: msOf(r.overdue_alerted_for),
  detail: r.detail ?? null,
});
const ts = (ms: number | null | undefined): SQL => (ms === null || ms === undefined ? sql`null` : sql`${new Date(ms)}::timestamptz`);
const inList = (values: readonly string[]): SQL => sql.join(values.map((v) => sql`${v}`), sql`, `);

type Executor = Pick<DbTransaction, 'execute'>;

interface AppealRow {
  id: string;
  case_id: string;
  event_id: string | null;
  account_id: string | null;
  pid: string | null;
  appeal_text: string | null;
  reason_category: string | null;
  received_at: Date | string | null;
  status: string;
  appeal_result: string | null;
  decided_by: string | null;
  decided_at: Date | string | null;
  block_list_change: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

interface DispatchRow {
  case_id: string;
  call: string;
  source_version: string | number;
  state: string;
  attempts: string | number;
  next_attempt_at: Date | string | null;
  claimed_until: Date | string | null;
  last_error: string | null;
  result: string | null;
  failed_alerted_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

const toAppeal = (r: AppealRow): VerificationCase => ({
  appealId: r.id,
  caseId: r.case_id,
  eventId: r.event_id,
  accountId: r.account_id,
  pid: r.pid,
  text: r.appeal_text,
  reasonCategory: r.reason_category,
  receivedAtMs: msOf(r.received_at),
  status: r.status as VerificationCaseStatus,
  appealResult: r.appeal_result as AppealOutcome | null,
  decidedBy: r.decided_by,
  decidedAtMs: msOf(r.decided_at),
  blockListChange: r.block_list_change as BlockListChange | null,
  createdAtMs: new Date(r.created_at).getTime(),
  updatedAtMs: new Date(r.updated_at).getTime(),
});

const toDispatch = (r: DispatchRow): CsCaseDispatchRow => ({
  caseId: r.case_id,
  call: r.call as DispatchCall,
  sourceVersion: Number(r.source_version),
  state: r.state as DispatchState,
  attempts: Number(r.attempts),
  nextAttemptAtMs: msOf(r.next_attempt_at),
  claimedUntilMs: msOf(r.claimed_until),
  lastError: r.last_error,
  result: r.result,
  failedAlertedAtMs: msOf(r.failed_alerted_at),
  createdAtMs: new Date(r.created_at).getTime(),
  updatedAtMs: new Date(r.updated_at).getTime(),
});

/** 같은 대상의 할 일이 다른 건이 열려 있어 지금은 열 수 없다. 보낸 쪽은 2xx가 아니면 다음 틱에 다시 보내므로, 앞 건을 해결하면 열린다 */
const waiting = (): ProblemError => new ProblemError({ type: 'cs-case-waiting', status: 503, title: '같은 대상의 다른 건을 해결한 뒤 엽니다', retryAfterSeconds: 60 });

/** 결정 트랜잭션의 판 겨룸(되돌린 뒤 412로 바꾼다) */
class StaleDecision extends Error {}

/** 한 건의 호출 차례(domain DISPATCH_CALLS와 같다, bot-defense §12 '기다림과 이어 보내기') */
const CALL_ORDER = sql`array['APPEAL_COPY', 'ACCOUNT_HOLD_OPEN', 'QUEUE_RESOLVE', 'TRUST_LABEL', 'ACCOUNT_HOLD_CLOSE', 'FAN_NOTICE']::text[]`;

@Injectable()
export class DrizzleCsCaseStore implements CsCaseStore, CsAppealStore, AbuseHandoverStore, AppealResultStore {
  readonly #idem: IdempotencyStore;

  constructor(@Inject(DATABASE) private readonly database: Database) {
    this.#idem = new IdempotencyStore({ clock: systemClock });
  }

  async #insertOpen(ex: Executor, input: CsCaseOpenInput): Promise<{ case: CsCase; created: boolean }> {
    // SETTLEMENT_ADJUSTMENT_SUGGESTED는 같은 정산서라도 결제(사건 키)마다 다른 건이다(F-07-8 J-T23 ③).
    // eventKey 중복은 receive가 먼저 거르므로, 이 종류는 (종류, 대상) 열린 건 유일 인덱스를 쓰지 않고 새로 넣는다.
    // 옛 인덱스가 남은 동안(ops 0125가 지우기 전)만 공제 차액과 환급 실패가 부딪친다. 그때는 합치지 않고 waiting으로 미룬다
    if (opensOwnCase(input)) {
      const inserted = (
        await ex.execute(sql`
          insert into cs_case (id, kind, target_ref, status, category, progress_due_at, result_due_at, created_at, updated_at, detail, assignee, event_id)
          values (${input.caseId}::uuid, ${input.kind}, ${input.targetRef}, 'OPEN', ${input.category ?? ''}, ${ts(input.progressDueAtMs)}, ${ts(input.resultDueAtMs)},
                  ${new Date(input.nowMs)}::timestamptz, ${new Date(input.nowMs)}::timestamptz, ${input.detail ?? null}, ${input.assignee ?? null}::uuid, ${input.eventId ?? null}::uuid)
          on conflict do nothing
          returning ${COLUMNS}`)
      ).rows as unknown as Row[];
      if (!inserted[0]) throw waiting();
      return { case: toCase(inserted[0]), created: true };
    }
    const inserted = (
      await ex.execute(sql`
        insert into cs_case (id, kind, target_ref, status, category, progress_due_at, result_due_at, created_at, updated_at, detail, assignee, event_id)
        values (${input.caseId}::uuid, ${input.kind}, ${input.targetRef}, 'OPEN', ${input.category ?? ''}, ${ts(input.progressDueAtMs)}, ${ts(input.resultDueAtMs)},
                ${new Date(input.nowMs)}::timestamptz, ${new Date(input.nowMs)}::timestamptz, ${input.detail ?? null}, ${input.assignee ?? null}::uuid, ${input.eventId ?? null}::uuid)
        on conflict (kind, target_ref) where status <> 'RESOLVED' and kind <> 'SETTLEMENT_ADJUSTMENT_SUGGESTED' and category <> 'DEDUCTION_GAP' do nothing
        returning ${COLUMNS}`)
    ).rows as unknown as Row[];
    if (inserted[0]) return { case: toCase(inserted[0]), created: true };
    const rows = (await ex.execute(sql`select ${COLUMNS} from cs_case where kind = ${input.kind} and target_ref = ${input.targetRef} and status <> 'RESOLVED' and category <> 'DEDUCTION_GAP' order by created_at limit 1`)).rows as unknown as Row[];
    if (!rows[0]) throw waiting();
    if (input.eventId !== undefined) await ex.execute(sql`update cs_case set event_id = ${input.eventId}::uuid where id = ${rows[0].id}::uuid and event_id is null`);
    return { case: toCase(rows[0]), created: false };
  }

  async open(input: CsCaseOpenInput): Promise<CsCase> {
    return (await this.#insertOpen(this.database.db, input)).case;
  }

  async receive(input: CsCaseOpenInput & { readonly eventKey: string }): Promise<{ result: CsCaseReceiveResult; case: CsCase }> {
    const appeal = input.kind === VERIFICATION_APPEAL_KIND && UUID.test(input.targetRef);
    return this.database.transaction(async (tx) => {
      const seen = (await tx.execute(sql`select c.* from cs_case_request r join cs_case c on c.id = r.case_id where r.event_key = ${input.eventKey}`)).rows as unknown as Row[];
      if (seen[0]) return { result: 'duplicate' as const, case: toCase(seen[0]) };
      // 이의 ID마다 건 하나(F-06-7): 이미 이의 행이 있으면 해결된 건이어도 그 건이고 eventKey를 그 건으로 적는다(보낼 호출은 더하지 않는다)
      if (appeal) {
        const known = (await tx.execute(sql`select c.* from verification_case v join cs_case c on c.id = v.case_id where v.id = ${input.targetRef}::uuid`)).rows as unknown as Row[];
        if (known[0]) {
          await tx.execute(sql`
            insert into cs_case_request (event_key, case_id, kind, received_at)
            values (${input.eventKey}, ${known[0].id}::uuid, ${input.kind}, ${new Date(input.nowMs)}::timestamptz)
            on conflict (event_key) do nothing`);
          return { result: 'duplicate' as const, case: toCase(known[0]) };
        }
      }
      const opened = await this.#insertOpen(tx, input);
      const recorded = await tx.execute(sql`
        insert into cs_case_request (event_key, case_id, kind, received_at)
        values (${input.eventKey}, ${opened.case.caseId}::uuid, ${input.kind}, ${new Date(input.nowMs)}::timestamptz)
        on conflict (event_key) do nothing
        returning event_key`);
      // 같은 eventKey가 동시에 들어와 다른 쪽이 먼저 적었으면 그 요청의 건으로 답한다(새 건은 이 트랜잭션이 열었을 때만 남는다)
      if (recorded.rows.length === 0) {
        if (opened.created) await tx.execute(sql`delete from cs_case where id = ${opened.case.caseId}::uuid`);
        const again = (await tx.execute(sql`select c.* from cs_case_request r join cs_case c on c.id = r.case_id where r.event_key = ${input.eventKey}`)).rows as unknown as Row[];
        return { result: 'duplicate' as const, case: toCase(again[0]!) };
      }
      if (appeal) await this.#openAppeal(tx, input.targetRef, opened.case, input.nowMs);
      // 소명 건을 처음 열면 병합 막기 OPEN(연 때의 판)을 같은 트랜잭션에 넣는다(ADR-0415)
      if (input.kind === APPEAL_KIND && opened.created) await this.#insertHold(tx, opened.case.caseId, 'ACCOUNT_HOLD_OPEN', opened.case.version, input.nowMs);
      return { result: opened.created ? ('opened' as const) : ('existing' as const), case: opened.case };
    });
  }

  /** 소명 건의 병합 막기 호출 하나(이미 있으면 그대로) */
  async #insertHold(ex: Executor, caseId: string, call: 'ACCOUNT_HOLD_OPEN' | 'ACCOUNT_HOLD_CLOSE', version: number, nowMs: number): Promise<void> {
    const at = new Date(nowMs);
    await ex.execute(sql`
      insert into cs_case_dispatch (case_id, call, source_version, state, attempts, next_attempt_at, created_at, updated_at)
      values (${caseId}::uuid, ${call}, ${version}, 'PENDING', 0, ${at}::timestamptz, ${at}::timestamptz, ${at}::timestamptz)
      on conflict (case_id, call) do nothing`);
  }

  /** 이의 행(내용 없음, PENDING)과 보낼 호출 APPEAL_COPY·ACCOUNT_HOLD_OPEN(연 때의 판)을 넣는다. 이미 있으면 그대로 */
  async #openAppeal(ex: Executor, appealId: string, c: CsCase, nowMs: number): Promise<void> {
    const at = new Date(nowMs);
    const inserted = await ex.execute(sql`
      insert into verification_case (id, case_id, status, created_at, updated_at)
      values (${appealId}::uuid, ${c.caseId}::uuid, 'PENDING', ${at}::timestamptz, ${at}::timestamptz)
      on conflict do nothing
      returning id`);
    if (inserted.rows.length === 0) return;
    await ex.execute(sql`
      insert into cs_case_dispatch (case_id, call, source_version, state, attempts, next_attempt_at, created_at, updated_at)
      values (${c.caseId}::uuid, 'APPEAL_COPY', ${c.version}, 'PENDING', 0, ${at}::timestamptz, ${at}::timestamptz, ${at}::timestamptz),
             (${c.caseId}::uuid, 'ACCOUNT_HOLD_OPEN', ${c.version}, 'PENDING', 0, ${at}::timestamptz, ${at}::timestamptz, ${at}::timestamptz)
      on conflict (case_id, call) do nothing`);
  }

  async find(caseId: string): Promise<CsCase | undefined> {
    if (!UUID.test(caseId)) return undefined;
    const rows = (await this.database.db.execute(sql`select ${COLUMNS} from cs_case where id = ${caseId}::uuid`)).rows as unknown as Row[];
    return rows[0] ? toCase(rows[0]) : undefined;
  }

  async findOpen(kind: CsCaseKind, targetRef: string): Promise<CsCase | undefined> {
    const rows = (await this.database.db.execute(sql`select ${COLUMNS} from cs_case where kind = ${kind} and target_ref = ${targetRef} and status <> 'RESOLVED' order by created_at limit 1`)).rows as unknown as Row[];
    return rows[0] ? toCase(rows[0]) : undefined;
  }

  async openByTargets(kind: CsCaseKind, targetRefs: readonly string[]): Promise<CsCase[]> {
    if (targetRefs.length === 0) return [];
    const { rows } = await this.database.db.execute(sql`select ${COLUMNS} from cs_case where kind = ${kind} and target_ref in (${inList(targetRefs)}) and status <> 'RESOLVED'`);
    return (rows as unknown as Row[]).map(toCase);
  }

  async countOpen(kinds: readonly CsCaseKind[]): Promise<ReadonlyMap<CsCaseKind, number>> {
    if (kinds.length === 0) return new Map();
    const { rows } = await this.database.db.execute(sql`
      select kind, count(*)::int as n from cs_case where status in ('OPEN', 'IN_PROGRESS') and kind in (${inList(kinds)}) group by kind`);
    return new Map((rows as { kind: CsCaseKind; n: number }[]).map((r) => [r.kind, r.n]));
  }

  async list(q: CsCaseListQuery): Promise<CsCase[]> {
    if (q.statuses.length === 0 || (q.kinds && q.kinds.length === 0)) return [];
    let where = sql`status in (${inList(q.statuses)})`;
    if (q.kinds) where = sql`${where} and kind in (${inList(q.kinds)})`;
    if (q.excludeKinds && q.excludeKinds.length > 0) where = sql`${where} and kind not in (${inList(q.excludeKinds)})`;
    if (q.excludeCategories && q.excludeCategories.categories.length > 0) {
      where = sql`${where} and not (kind = ${q.excludeCategories.kind} and category in (${inList(q.excludeCategories.categories)}))`;
    }
    if (q.dueAtOrBeforeMs !== undefined) where = sql`${where} and next_due_at <= ${new Date(q.dueAtOrBeforeMs)}::timestamptz`;
    if (q.after) {
      const due = q.after.nextDueMs === null ? sql`'infinity'::timestamptz` : sql`${new Date(q.after.nextDueMs)}::timestamptz`;
      where = sql`${where} and (next_due_at, id) > (${due}, ${q.after.caseId}::uuid)`;
    }
    const rows = (await this.database.db.execute(sql`select ${COLUMNS} from cs_case where ${where} order by next_due_at, id limit ${q.limit}`)).rows as unknown as Row[];
    return rows.map(toCase);
  }

  async update(next: CsCase, expectedVersion: number, audit?: AuditRecord): Promise<boolean> {
    if (!UUID.test(next.caseId)) return false;
    return this.database.transaction(async (tx) => {
      if (!(await this.#updateRow(tx, next, expectedVersion))) return false;
      // 소명 건을 해결하면 병합 막기 CLOSE(해결한 판)를 같은 트랜잭션에 넣는다(ADR-0415). 해결은 끝이라 한 번뿐이다
      if (next.kind === APPEAL_KIND && next.status === 'RESOLVED') await this.#insertHold(tx, next.caseId, 'ACCOUNT_HOLD_CLOSE', next.version, next.updatedAtMs);
      if (audit) await appendAuditIn(tx, audit);
      return true;
    });
  }

  /** 판이 맞을 때만 상태·배정·결과를 바꾼다 */
  async #updateRow(ex: Executor, next: CsCase, expectedVersion: number): Promise<boolean> {
    const updated = await ex.execute(sql`
      update cs_case set
        status = ${next.status},
        assignee = ${next.assignee === null ? sql`null` : sql`${next.assignee}::uuid`},
        result_note = ${next.resultNote},
        resolved_at = ${ts(next.resolvedAtMs)},
        version = ${next.version},
        updated_at = ${new Date(next.updatedAtMs)}::timestamptz
      where id = ${next.caseId}::uuid and version = ${expectedVersion}
      returning id`);
    return updated.rows.length > 0;
  }

  // ---- 현장 확인 건을 남용 표시로 넘기기(GAT-310, ADR-0532) ----

  async handOver(w: HandoverWrite): Promise<{ abuseCase: CsCase; opened: boolean } | undefined> {
    return this.database.transaction(async (tx) => {
      // 현장 확인 건의 행 갱신이 겨루는 요청을 줄 세운다. 진 쪽은 판이 달라 아무것도 쓰지 않는다
      if (!(await this.#updateRow(tx, w.resolved, w.expectedVersion))) return undefined;
      const { case: abuseCase, created } = await this.#insertOpen(tx, w.open);
      await tx.execute(sql`
        insert into cs_case_request (event_key, case_id, kind, received_at)
        values (${handoverEventKey(w.resolved.caseId)}, ${abuseCase.caseId}::uuid, 'ABUSE_FLAG', ${new Date(w.open.nowMs)}::timestamptz)`);
      await w.inTx(tx, abuseCase);
      await appendAuditIn(tx, w.audit(abuseCase));
      return { abuseCase, opened: created };
    });
  }

  async handoverOf(flaggedCaseId: string): Promise<CsCase | undefined> {
    const rows = (await this.database.db.execute(sql`select c.* from cs_case_request r join cs_case c on c.id = r.case_id where r.event_key = ${handoverEventKey(flaggedCaseId)}`)).rows as unknown as Row[];
    return rows[0] ? toCase(rows[0]) : undefined;
  }

  async handedOverTo(abuseCaseId: string, limit: number): Promise<CsCase[]> {
    const keys = (
      await this.database.db.execute(sql`
        select event_key from cs_case_request where case_id = ${abuseCaseId}::uuid and event_key like ${HANDOVER_KEY_PATTERN}
        order by received_at, event_key limit ${limit}`)
    ).rows as unknown as { event_key: string }[];
    const ids = keys.flatMap((k) => flaggedCaseIdOfKey(k.event_key) ?? []);
    if (ids.length === 0) return [];
    const rows = (await this.database.db.execute(sql`select ${COLUMNS} from cs_case where id in (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})`)).rows as unknown as Row[];
    const byId = new Map(rows.map((r) => [r.id, toCase(r)]));
    return ids.flatMap((id) => byId.get(id) ?? []);
  }

  async markAlerted(caseId: string, marks: { readonly dueSoonForMs?: number; readonly overdueForMs?: number }): Promise<void> {
    const sets: SQL[] = [];
    if (marks.dueSoonForMs !== undefined) sets.push(sql`due_soon_alerted_for = ${new Date(marks.dueSoonForMs)}::timestamptz`);
    if (marks.overdueForMs !== undefined) sets.push(sql`overdue_alerted_for = ${new Date(marks.overdueForMs)}::timestamptz`);
    if (sets.length === 0 || !UUID.test(caseId)) return;
    await this.database.db.execute(sql`update cs_case set ${sql.join(sets, sql`, `)} where id = ${caseId}::uuid`);
  }

  async resolvedWithAlerts(limit: number): Promise<CsCase[]> {
    const rows = (
      await this.database.db.execute(sql`
        select ${COLUMNS} from cs_case
         where status = 'RESOLVED' and (due_soon_alerted_for is not null or overdue_alerted_for is not null)
         order by id limit ${limit}`)
    ).rows as unknown as Row[];
    return rows.map(toCase);
  }

  async clearAlerted(caseId: string): Promise<void> {
    if (!UUID.test(caseId)) return;
    await this.database.db.execute(sql`update cs_case set due_soon_alerted_for = null, overdue_alerted_for = null where id = ${caseId}::uuid`);
  }

  // ---- 추가 검증 이의(F-06-7) ----

  async appealOf(caseId: string): Promise<VerificationCase | undefined> {
    if (!UUID.test(caseId)) return undefined;
    const rows = (await this.database.db.execute(sql`select * from verification_case where case_id = ${caseId}::uuid`)).rows as unknown as AppealRow[];
    return rows[0] ? toAppeal(rows[0]) : undefined;
  }

  async dispatchRowsOf(caseId: string): Promise<CsCaseDispatchRow[]> {
    if (!UUID.test(caseId)) return [];
    const rows = (await this.database.db.execute(sql`select * from cs_case_dispatch where case_id = ${caseId}::uuid order by array_position(${CALL_ORDER}, call)`)).rows as unknown as DispatchRow[];
    return rows.map(toDispatch);
  }

  async copyAppealContent(caseId: string, c: AppealContent, nowMs: number): Promise<void> {
    await this.database.db.execute(sql`
      update verification_case set
        event_id = ${c.eventId}::uuid,
        account_id = ${c.accountId}::uuid,
        pid = ${c.pid},
        appeal_text = ${c.text},
        reason_category = ${c.reasonCategory},
        received_at = ${new Date(c.receivedAtMs)}::timestamptz,
        status = case when status = 'SKIPPED' then 'PENDING' else status end,
        updated_at = ${new Date(nowMs)}::timestamptz
      where case_id = ${caseId}::uuid and event_id is null`);
  }

  async updateAppeal(caseId: string, patch: { readonly status?: VerificationCaseStatus; readonly blockListChange?: BlockListChange }, nowMs: number): Promise<void> {
    const sets: SQL[] = [sql`updated_at = ${new Date(nowMs)}::timestamptz`];
    if (patch.status !== undefined) sets.push(sql`status = ${patch.status}`);
    if (patch.blockListChange !== undefined) sets.push(sql`block_list_change = ${patch.blockListChange}`);
    await this.database.db.execute(sql`update verification_case set ${sql.join(sets, sql`, `)} where case_id = ${caseId}::uuid`);
  }

  async findDecisionRecord(idem: AppealDecisionWrite['idem']): Promise<{ readonly requestHash: Uint8Array; readonly caseId: string | null } | undefined> {
    const rows = (
      await this.database.db.execute(sql`
        select request_hash, result_ref from idempotency_record
         where account_ref = ${idem.accountRef} and operation = ${idem.operation} and idempotency_key = ${idem.key}`)
    ).rows as unknown as Array<{ request_hash: Buffer; result_ref: string | null }>;
    return rows[0] ? { requestHash: new Uint8Array(rows[0].request_hash), caseId: rows[0].result_ref } : undefined;
  }

  async decide(w: AppealDecisionWrite): Promise<AppealDecisionResult> {
    const caseId = w.next.caseId;
    const at = new Date(w.decidedAtMs);
    try {
      return await this.database.transaction(async (tx) =>
        this.#idem.run<AppealDecisionResult>(tx, w.idem, {
          execute: async () => {
            const updated = await tx.execute(sql`
              update cs_case set
                status = ${w.next.status},
                result_note = ${w.next.resultNote},
                resolved_at = ${ts(w.next.resolvedAtMs)},
                version = ${w.next.version},
                updated_at = ${new Date(w.next.updatedAtMs)}::timestamptz
              where id = ${caseId}::uuid and version = ${w.expectedVersion} and status <> 'RESOLVED'
              returning id`);
            if (updated.rows.length === 0) throw new StaleDecision();
            await tx.execute(sql`
              update verification_case set appeal_result = ${w.outcome}, decided_by = ${w.decidedBy}::uuid, decided_at = ${at}::timestamptz, status = case when status = 'SKIPPED' then 'SKIPPED' else 'RUNNING' end, updated_at = ${at}::timestamptz
              where case_id = ${caseId}::uuid`);
            for (const call of w.calls) {
              await tx.execute(sql`
                insert into cs_case_dispatch (case_id, call, source_version, state, attempts, next_attempt_at, created_at, updated_at)
                values (${caseId}::uuid, ${call}, ${w.next.version}, 'PENDING', 0, ${at}::timestamptz, ${at}::timestamptz, ${at}::timestamptz)`);
            }
            await appendAuditIn(tx, w.audit);
            return { resultRef: caseId, value: { kind: 'decided' } };
          },
          replay: async (ref) => ({ kind: 'replay', caseId: ref }),
        }),
      );
    } catch (err) {
      if (err instanceof StaleDecision) return { kind: 'stale' };
      throw err;
    }
  }

  async #claim(where: SQL, order: SQL, limit: number | null, nowMs: number, claimMs: number): Promise<CsCaseDispatchRow[]> {
    const rows = (
      await this.database.db.execute(sql`
        with s as (
          select case_id, call from cs_case_dispatch
           where state <> 'APPLIED' and (claimed_until is null or claimed_until < ${new Date(nowMs)}::timestamptz) and ${where}
           order by ${order} ${limit === null ? sql`` : sql`limit ${limit}`}
           for update skip locked)
        update cs_case_dispatch d set claimed_until = ${new Date(nowMs + claimMs)}::timestamptz
          from s
         where d.case_id = s.case_id and d.call = s.call
        returning d.*`)
    ).rows as unknown as DispatchRow[];
    return rows.map(toDispatch);
  }

  async claimDue(nowMs: number, limit: number, claimMs: number): Promise<CsCaseDispatchRow[]> {
    return this.#claim(sql`next_attempt_at <= ${new Date(nowMs)}::timestamptz`, sql`next_attempt_at, case_id`, limit, nowMs, claimMs);
  }

  async claimCase(caseId: string, nowMs: number, claimMs: number): Promise<CsCaseDispatchRow[]> {
    if (!UUID.test(caseId)) return [];
    return this.#claim(sql`case_id = ${caseId}::uuid and next_attempt_at is not null`, sql`call`, null, nowMs, claimMs);
  }

  // ---- 소명(APPEAL) 병합 막기(ops 0058, ADR-0415) ----

  async appealHoldOf(caseId: string): Promise<{ readonly accountId: string | null } | undefined> {
    if (!UUID.test(caseId)) return undefined;
    const rows = (
      await this.database.db.execute(sql`
        select a.account_id from cs_case c left join appeal_account a on a.appeal_id::text = c.target_ref
         where c.id = ${caseId}::uuid and c.kind = ${APPEAL_KIND}`)
    ).rows as unknown as Array<{ account_id: string | null }>;
    return rows[0] ? { accountId: rows[0].account_id } : undefined;
  }

  async linkAppealAccount(i: { appealId: string; accountId: string; nowMs: number; source?: AppealSource }): Promise<void> {
    const at = new Date(i.nowMs);
    await this.database.transaction(async (tx) => {
      await tx.execute(sql`
        insert into appeal_account (appeal_id, account_id, created_at, source, source_ref)
        values (${i.appealId}::uuid, ${i.accountId}::uuid, ${at}::timestamptz, ${i.source?.kind ?? null}, ${i.source?.ref ?? null}::uuid)
        on conflict (appeal_id) do nothing`);
      await tx.execute(sql`
        update cs_case_dispatch d set next_attempt_at = ${at}::timestamptz, updated_at = ${at}::timestamptz
          from cs_case c
         where c.id = d.case_id and c.kind = ${APPEAL_KIND} and c.target_ref = ${i.appealId}
           and d.call in ('ACCOUNT_HOLD_OPEN', 'ACCOUNT_HOLD_CLOSE') and d.state <> 'APPLIED'
           and d.last_error = ${APPEAL_ACCOUNT_MISSING} and d.next_attempt_at > ${at}::timestamptz`);
    });
  }

  async unreportedAppeals(limit: number): Promise<readonly UnreportedAppeal[]> {
    const rows = (
      await this.database.db.execute(sql`
        select appeal_id, source, source_ref, created_at, result, result_note, decided_at from appeal_account
         where source is not null and reported_at is null order by created_at limit ${limit}`)
    ).rows as unknown as { appeal_id: string; source: AppealSource['kind']; source_ref: string; created_at: Date | string; result: AppealVerdict['result']; result_note: string | null; decided_at: Date | string | null }[];
    return rows.map((r) => ({
      appealId: r.appeal_id,
      source: { kind: r.source, ref: r.source_ref },
      createdAtMs: new Date(r.created_at).getTime(),
      outcome: r.decided_at === null ? null : { result: r.result, note: r.result_note, decidedAtMs: new Date(r.decided_at).getTime() },
    }));
  }

  async recordAppealVerdict(appealId: string, o: AppealVerdict): Promise<void> {
    await this.database.db.execute(sql`
      update appeal_account set result = ${o.result}, result_note = ${o.note}, decided_at = ${new Date(o.decidedAtMs)}::timestamptz
       where appeal_id = ${appealId}::uuid and decided_at is null`);
  }

  async closeAppealReport(appealId: string, nowMs: number): Promise<void> {
    await this.database.db.execute(sql`update appeal_account set reported_at = ${new Date(nowMs)}::timestamptz where appeal_id = ${appealId}::uuid and reported_at is null`);
  }

  async saveDispatch(row: CsCaseDispatchRow): Promise<void> {
    await this.database.db.execute(sql`
      update cs_case_dispatch set
        state = ${row.state},
        attempts = ${row.attempts},
        next_attempt_at = ${ts(row.nextAttemptAtMs)},
        claimed_until = null,
        last_error = ${row.lastError},
        result = ${row.result},
        failed_alerted_at = ${ts(row.failedAlertedAtMs)},
        updated_at = ${new Date(row.updatedAtMs)}::timestamptz
      where case_id = ${row.caseId}::uuid and call = ${row.call}`);
  }

  /**
   * 소명 계정 링크 파기(ADR-0422 결정 5, docs/data.md §6 '소명 본문'): 그 소명 ID의 소명 건(APPEAL)이 모두 해결됐으면 가장 늦은 resolved_at + interval '3 years',
   * 건이 없으면 created_at + interval '3 years'가 지난 링크를 limit개까지 지운다. 열린 소명 건의 링크는 지우지 않는다. 시각은 앱 시계다. 지운 수
   */
  async purgeAppealAccounts(i: { nowMs: number; limit: number }): Promise<number> {
    const out = await this.database.db.execute(sql`
      with doomed as (
        select a.appeal_id from appeal_account a
         where not exists (select 1 from cs_case c where c.kind = ${APPEAL_KIND} and c.target_ref = a.appeal_id::text and c.status <> 'RESOLVED')
           and coalesce((select max(c.resolved_at) from cs_case c where c.kind = ${APPEAL_KIND} and c.target_ref = a.appeal_id::text), a.created_at) + interval '3 years'
               <= ${new Date(i.nowMs)}::timestamptz
         limit ${i.limit})
      delete from appeal_account a using doomed d where a.appeal_id = d.appeal_id`);
    return Number((out as { rowCount?: number | null }).rowCount ?? 0);
  }
}
