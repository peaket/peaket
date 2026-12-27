// 수사기관 자료 모으기 유스케이스(F-03-8-ops, control-tower §9 '자료 추출·제출 승인' ①④·P3 셈·P7 뽑기, ADR-0430 결정 1~8,
// 계획 docs/review/plans/F-03-8-ops.md §3.3~§3.5·§3.8, 감독 결정 O-3·O-4·O-7·O-9).
// 차례: 대상자 잇기 → 항목마다 셈(또는 뽑기) → 받은 행 한 번 더 보기 → 상한 → 제출 파일 CSV.
// - 잇기: ACCOUNT_ID·PHONE·EMAIL은 identity, ORDER_NUMBER는 purchase로 잇고, purchase가 준 계정은 identity에 ACCOUNT_ID로 다시 보내
//   병합 묶음을 더한다 [가정]. 대상 계정 묶음 S는 그 합(소문자)이다. 원천에는 S만 간다.
// - 기간: 요청서 기간 ∩ 추출 기간(O-4). 통신이용자정보는 기간을 보내지 않는다(정본 ⓑ).
// - 구매자 정보: 예매자 칸(purchase BUYER_INFO, 기간) + 결제 메타(payment, 주문 ID). 결제 메타의 주문 ID와 예매자 칸의 기간 재확인은
//   purchase BOOKINGS를 기간 없이 읽은 내부 잇기 표로 한다(파일에는 싣지 않는다, O-3).
// - 부분 실패는 없다: 원천 하나·항목 하나라도 실패하면 셈·뽑기 전체가 던진다(셈은 rowCounts 없음, 뽑기는 APPROVED에 남음, P7·O-7).
// - 로그는 요청 ID·항목·건수·결과·오류 표지뿐이다. 대상자 값·계정 ID·행 값·원천 오류 글을 싣지 않는다(asvs control-tower 16.2.5).
import type { Clock } from '@peaket/platform';
import {
  accountKey,
  AUTHORITY_ACCOUNT_BATCH,
  AUTHORITY_ORDER_BATCH,
  AUTHORITY_ROW_LIMIT,
  AUTHORITY_SUBJECT_BATCH,
  AUTHORITY_TOTAL_BUDGET_MS,
  AuthorityExtractionFailed,
  chunksOf,
  effectivePeriod,
  periodFieldsOf,
  rowInScope,
  rowKeyOf,
  type AuthorityExtractionLog,
  type AuthorityExtractionResult,
  type AuthorityOrderIndex,
  type AuthorityPeriod,
  type AuthorityQuery,
  type AuthorityRow,
  type AuthorityRowKind,
  type AuthorityRowSource,
  type AuthorityScope,
  type AuthoritySources,
  type AuthoritySubjectSource,
} from '../domain/authority-extract.js';
import { buildAuthoritySubmissionCsv } from '../domain/authority-submission.js';
import type { DataItemKind, DataRequestRecord, DataRequestSubject } from '../domain/data-request.js';
import type { AuthorityDataCounter, AuthorityExtractor } from '../domain/ports.js';

export interface AuthorityExtractionDeps {
  readonly sources: AuthoritySources;
  readonly clock: Clock;
  readonly log: AuthorityExtractionLog;
  /** 한 항목 파일 행 상한. 시험이 줄이려고 둔다(기본 AUTHORITY_ROW_LIMIT) */
  readonly rowLimit?: number;
  /** 한 번 셈·뽑기 전체 시간(기본 AUTHORITY_TOTAL_BUDGET_MS) */
  readonly totalBudgetMs?: number;
}

type ExtractionInput = Parameters<AuthorityExtractor['extract']>[0];

/** 한 번의 셈·뽑기에 함께 쓰는 값 */
interface Run {
  readonly requestId: string;
  readonly period: AuthorityPeriod;
  /** 단조 시계로 잰 마감 */
  readonly deadlineMs: number;
}

/** 대상자 잇기 결과 */
interface Resolved {
  /** 대상 계정 묶음(소문자, 정렬) */
  readonly accounts: readonly string[];
  /** 계정으로 잇지 못한 대상자 수 */
  readonly unresolved: number;
}

const SAFE_CODE = /^[A-Za-z0-9_-]{1,64}$/;

/** 로그·오류에 실어도 되는 원천 오류 표지: gRPC 상태 번호, 값 없는 코드, 오류 이름. 오류 글은 보지 않는다 */
function sourceCodeOf(e: unknown): string | number | undefined {
  const x = e as { code?: unknown } | null | undefined;
  if (typeof x?.code === 'number' && Number.isInteger(x.code)) return x.code;
  if (typeof x?.code === 'string' && SAFE_CODE.test(x.code)) return x.code;
  if (e instanceof Error && SAFE_CODE.test(e.name)) return e.name;
  return undefined;
}

const fail = (result: AuthorityExtractionResult, item: DataItemKind | undefined, code?: string): AuthorityExtractionFailed => new AuthorityExtractionFailed(result, item, code);

export class AuthorityExtraction implements AuthorityDataCounter, AuthorityExtractor {
  readonly #rowLimit: number;
  readonly #budgetMs: number;

  constructor(private readonly d: AuthorityExtractionDeps) {
    this.#rowLimit = d.rowLimit ?? AUTHORITY_ROW_LIMIT;
    this.#budgetMs = d.totalBudgetMs ?? AUTHORITY_TOTAL_BUDGET_MS;
  }

  /** 항목별 행 수(O-7: 모두 아니면 없음, 구매자 정보는 예매자 칸 + 결제 메타, 상한을 넘어도 센 값 그대로) */
  async countRows(input: ExtractionInput): Promise<Readonly<Record<string, number>>> {
    const run = this.#start(input);
    try {
      const { accounts } = await this.#resolve(run, input.request.subjects);
      const counts: Record<string, number> = {};
      for (const item of input.dataItems) counts[item] = await this.#countItem(run, accounts, item);
      this.d.log.info({ event: 'data-request-count', requestId: run.requestId, items: [...input.dataItems] }, '수사기관 자료 행 수를 셌다');
      return counts;
    } catch (e) {
      throw this.#failed(run, 'data-request-count-failed', e);
    }
  }

  /** 승인된 범위의 행을 모아 제출 파일을 만든다. 한 원천이라도 실패하거나 범위 밖 행이 오면 던진다(파일 없음) */
  async extract(input: ExtractionInput): Promise<{ readonly bytes: Uint8Array; readonly mediaType: 'text/csv' }> {
    const run = this.#start(input);
    try {
      const resolved = await this.#resolve(run, input.request.subjects);
      // 항목마다 10만 행까지라 펼쳐 넣기(push(...)) 대신 이어 붙인다(인자 수 한계)
      let rows: AuthorityRow[] = [];
      for (const item of input.dataItems) rows = rows.concat(await this.#extractItem(run, resolved.accounts, item));
      const bytes = buildAuthoritySubmissionCsv({
        request: input.request,
        items: input.dataItems,
        ...periodFieldsOf(run.period),
        generatedAtMs: this.d.clock.now(),
        unresolvedSubjects: resolved.unresolved,
        rows,
      });
      this.d.log.info({ event: 'data-request-extract', requestId: run.requestId, items: [...input.dataItems], rows: rows.length }, '수사기관 자료 제출 파일을 만들었다');
      return { bytes, mediaType: 'text/csv' };
    } catch (e) {
      throw this.#failed(run, 'data-request-extract-failed', e);
    }
  }

  /** 요청서 대상자의 계정(병합된 계정 포함). 원천이 실패하면 던진다 */
  async accountsOf(request: DataRequestRecord): Promise<readonly string[]> {
    const run = this.#start({ request, dataItems: [] });
    try {
      return (await this.#resolve(run, request.subjects)).accounts;
    } catch (e) {
      throw this.#failed(run, 'data-request-subjects-failed', e);
    }
  }

  #start(input: ExtractionInput): Run {
    return {
      requestId: input.request.requestId,
      period: effectivePeriod(input.request, input),
      deadlineMs: this.d.clock.monotonicMs() + this.#budgetMs,
    };
  }

  /** 실패를 AuthorityExtractionFailed로 맞추고 값 없는 줄 하나를 남긴다 */
  #failed(run: Run, event: string, e: unknown): AuthorityExtractionFailed {
    const failed = e instanceof AuthorityExtractionFailed ? e : new AuthorityExtractionFailed('source-error', undefined, sourceCodeOf(e));
    this.d.log.warn(
      { event, requestId: run.requestId, result: failed.result, ...(failed.item ? { item: failed.item } : {}), ...(failed.code !== undefined ? { code: failed.code } : {}) },
      '수사기관 자료 셈·뽑기가 실패했다',
    );
    return failed;
  }

  /** 원천 호출 하나: 남은 시간을 보고, 실패는 source-error(항목·오류 표지만)로 바꾼다 */
  async #call<T>(run: Run, item: DataItemKind | undefined, f: () => Promise<T>): Promise<T> {
    if (this.d.clock.monotonicMs() >= run.deadlineMs) throw fail('source-error', item, 'budget');
    try {
      return await f();
    } catch (e) {
      if (e instanceof AuthorityExtractionFailed) throw e;
      throw new AuthorityExtractionFailed('source-error', item, sourceCodeOf(e));
    }
  }

  /** 배선되지 않은 원천은 '원천 없음'으로 실패한다(값을 지어내지 않는다) */
  #need<S>(source: S | undefined, item: DataItemKind | undefined): S {
    if (!source) throw fail('source-error', item, 'not-wired');
    return source;
  }

  async #resolve(run: Run, subjects: readonly DataRequestSubject[]): Promise<Resolved> {
    const found: (readonly string[])[] = subjects.map(() => []);
    const byIdentity = subjects.flatMap((s, i) => (s.kind === 'ORDER_NUMBER' ? [] : [{ s, i }]));
    const byOrder = subjects.flatMap((s, i) => (s.kind === 'ORDER_NUMBER' ? [{ s, i }] : []));

    const resolveInto = async (source: AuthoritySubjectSource, part: readonly { s: DataRequestSubject; i: number }[]): Promise<void> => {
      for (const chunk of chunksOf(part, AUTHORITY_SUBJECT_BATCH)) {
        const answer = await this.#call(run, undefined, () => source.resolve({ dataRequestId: run.requestId, subjects: chunk.map((x) => x.s) }));
        chunk.forEach((x, j) => (found[x.i] = answer[j] ?? []));
      }
    };
    if (byIdentity.length > 0) await resolveInto(this.#need(this.d.sources.accounts, undefined), byIdentity);
    if (byOrder.length > 0) await resolveInto(this.#need(this.d.sources.orders, undefined), byOrder);

    // 예매번호로 찾은 계정은 identity에 계정 ID로 다시 보내 병합된 대표·흡수 계정을 함께 얻는다 [가정]
    const merged: string[] = [];
    const orderAccounts = [...new Set(byOrder.flatMap((x) => found[x.i]!))];
    if (orderAccounts.length > 0) {
      const identity = this.#need(this.d.sources.accounts, undefined);
      for (const chunk of chunksOf(orderAccounts, AUTHORITY_SUBJECT_BATCH)) {
        const answer = await this.#call(run, undefined, () =>
          identity.resolve({ dataRequestId: run.requestId, subjects: chunk.map((value) => ({ kind: 'ACCOUNT_ID' as const, value })) }),
        );
        for (const ids of answer) merged.push(...ids);
      }
    }
    const accounts = [...new Set([...found.flat(), ...merged].map(accountKey))].sort();
    return { accounts, unresolved: found.filter((ids) => ids.length === 0).length };
  }

  /** 항목 하나의 행 수 */
  async #countItem(run: Run, accounts: readonly string[], item: DataItemKind): Promise<number> {
    switch (item) {
      case 'SUBSCRIBER_INFO':
        return this.#sumCounts(run, item, this.#need(this.d.sources.accounts, item), accounts, AUTHORITY_ACCOUNT_BATCH, {});
      case 'BOOKINGS':
        return this.#sumCounts(run, item, this.#need(this.d.sources.orders, item), accounts, AUTHORITY_ACCOUNT_BATCH, run.period);
      case 'POSTS':
        return this.#sumCounts(run, item, this.#need(this.d.sources.posts, item), accounts, AUTHORITY_ACCOUNT_BATCH, run.period);
      case 'ACCESS_LOGS':
        return this.#sumCounts(run, item, this.#need(this.d.sources.accessLogs, item), accounts, AUTHORITY_ACCOUNT_BATCH, run.period);
      case 'BUYER_INFO': {
        const orders = this.#need(this.d.sources.orders, item);
        const payments = this.#need(this.d.sources.payments, item);
        const buyers = await this.#sumCounts(run, item, orders, accounts, AUTHORITY_ACCOUNT_BATCH, run.period);
        const index = await this.#orderIndex(run, orders, accounts);
        const metas = await this.#sumCounts(run, item, payments, [...index.keys()], AUTHORITY_ORDER_BATCH, run.period);
        return buyers + metas;
      }
    }
  }

  async #sumCounts(run: Run, item: DataItemKind, source: AuthorityRowSource, ids: readonly string[], batch: number, period: AuthorityPeriod): Promise<number> {
    let total = 0;
    for (const chunk of chunksOf(ids, batch)) {
      const n = await this.#call(run, item, () => source.count(this.#query(run, item, chunk, period)));
      if (!Number.isSafeInteger(n) || n < 0) throw fail('source-error', item, 'malformed-count');
      total += n;
    }
    return total;
  }

  /** 항목 하나의 행(한 번 더 보기·중복·상한을 통과한 것만, 하나라도 어기면 던진다) */
  async #extractItem(run: Run, accounts: readonly string[], item: DataItemKind): Promise<AuthorityRow[]> {
    const scope: AuthorityScope = { accounts: new Set(accounts), period: run.period };
    const kept = this.#collector(item, scope);
    switch (item) {
      case 'SUBSCRIBER_INFO': {
        const source = this.#need(this.d.sources.accounts, item);
        for (const chunk of chunksOf(accounts, AUTHORITY_ACCOUNT_BATCH)) await this.#readAll(run, item, source, this.#query(run, item, chunk, {}), (row) => kept.add(row, 'SUBSCRIBER_INFO'));
        break;
      }
      case 'BOOKINGS':
      case 'POSTS':
      case 'ACCESS_LOGS': {
        const source = this.#need(item === 'BOOKINGS' ? this.d.sources.orders : item === 'POSTS' ? this.d.sources.posts : this.d.sources.accessLogs, item);
        for (const chunk of chunksOf(accounts, AUTHORITY_ACCOUNT_BATCH)) await this.#readAll(run, item, source, this.#query(run, item, chunk, run.period), (row) => kept.add(row, item));
        break;
      }
      case 'BUYER_INFO': {
        const orders = this.#need(this.d.sources.orders, item);
        const payments = this.#need(this.d.sources.payments, item);
        const index = await this.#orderIndex(run, orders, accounts);
        for (const chunk of chunksOf(accounts, AUTHORITY_ACCOUNT_BATCH)) {
          await this.#readAll(run, item, orders, this.#query(run, item, chunk, run.period), (row) => kept.add(row, 'BUYER', { orders: index }));
        }
        for (const chunk of chunksOf([...index.keys()], AUTHORITY_ORDER_BATCH)) {
          const sentOrderIds = new Set(chunk);
          await this.#readAll(run, item, payments, this.#query(run, item, chunk, run.period), (row) => kept.add(row, 'PAYMENT_META', { sentOrderIds }));
        }
        break;
      }
    }
    return kept.rows;
  }

  /**
   * 내부 잇기 표: purchase BOOKINGS를 기간 없이 읽어 주문 ID → (계정, 주문 시각). 파일에는 싣지 않는다(O-3).
   * 결제 메타는 이 표의 주문 ID 전부로 묻는다(기간 앞 주문의 기간 안 승인도 든다). 행은 같은 한 번 더 보기를 거친다
   */
  async #orderIndex(run: Run, orders: AuthorityRowSource, accounts: readonly string[]): Promise<AuthorityOrderIndex> {
    const scope: AuthorityScope = { accounts: new Set(accounts), period: {} };
    const index = new Map<string, { accountId: string; orderedAtMs: number }>();
    for (const chunk of chunksOf(accounts, AUTHORITY_ACCOUNT_BATCH)) {
      await this.#readAll(run, 'BUYER_INFO', orders, this.#query(run, 'BOOKINGS', chunk, {}), (row) => {
        if (row.kind !== 'BOOKINGS' || !rowInScope(row, 'BOOKINGS', scope)) throw fail('out-of-scope', 'BUYER_INFO');
        if (index.has(row.orderId)) throw fail('source-error', 'BUYER_INFO', 'duplicate-row');
        index.set(row.orderId, { accountId: row.accountId, orderedAtMs: row.orderedAtMs });
      });
    }
    return index;
  }

  #query(run: Run, item: DataItemKind, ids: readonly string[], period: AuthorityPeriod): AuthorityQuery {
    return { dataRequestId: run.requestId, ids, item, ...periodFieldsOf(period) };
  }

  /** nextCursor가 빌 때까지 쪽을 넘긴다. 같은 커서가 다시 오거나 쪽 수가 상한을 넘으면 원천 결함으로 멈춘다 */
  async #readAll(run: Run, item: DataItemKind, source: AuthorityRowSource, q: AuthorityQuery, onRow: (row: AuthorityRow) => void): Promise<void> {
    const seen = new Set<string>();
    let cursor = '';
    for (let pages = 1; ; pages++) {
      if (pages > this.#rowLimit + 1) throw fail('source-error', item, 'too-many-pages');
      const page = await this.#call(run, item, () => source.page(q, cursor));
      for (const row of page.rows) onRow(row);
      if (page.nextCursor === '') return;
      if (page.nextCursor === cursor || seen.has(page.nextCursor)) throw fail('source-error', item, 'cursor-repeat');
      seen.add(page.nextCursor);
      cursor = page.nextCursor;
    }
  }

  /** 항목 하나의 행 모음: 범위 밖이면 out-of-scope, 같은 열쇠가 두 번이면 source-error, 상한을 넘으면 over-limit */
  #collector(item: DataItemKind, scope: AuthorityScope) {
    const rows: AuthorityRow[] = [];
    const keys = new Set<string>();
    const limit = this.#rowLimit;
    return {
      rows,
      add(row: AuthorityRow, expect: AuthorityRowKind, extra: Parameters<typeof rowInScope>[3] = {}): void {
        if (!rowInScope(row, expect, scope, extra)) throw fail('out-of-scope', item);
        const key = rowKeyOf(row);
        if (key !== undefined) {
          const tagged = `${row.kind}:${key}`;
          if (keys.has(tagged)) throw fail('source-error', item, 'duplicate-row');
          keys.add(tagged);
        }
        rows.push(row);
        if (rows.length > limit) throw fail('over-limit', item);
      },
    };
  }
}

