// 탈퇴한 계정의 알림 정보 파기와, 굿즈 수령인·소명 본문의 분리 보관과 파기(FR-044, ADR-0555, docs/data.md §6).
// - 탈퇴 사건을 받으면 푸시 구독·알림 신청·알림함을 바로 지우고, 계정을 retention.withdrawn_account에 적는다.
// - 정비 일 withdrawal-separate(매일)가 그 계정의 끝난 굿즈 주문의 수령인 칸, 끝난 소명의 본문, 닫힌 문의의 제목과 글을 보존 전용 표로 옮긴다.
//   배송 중이거나 판매자가 배송지를 볼 수 있는 동안(배송 완료 뒤 3개월, ADR-0531)은 옮기지 않는다. 결정을 기다리는 소명도 그대로 둔다.
// - 알림함은 전달의 증거가 아니라서(소명 안내의 전달 기록은 fraud_appeal_notice와 이메일 원장에 있다, ADR-0558 결정 2) 진행 중인 일이 있어도 지운다.
// - 기한이 지나면 지운다: 알림함 1년, 굿즈 수령인 5년, 소명 본문 처리 뒤 3년. 환불·분쟁·정산이 끝나지 않았거나 보전 표시(retention.record_hold)가 있으면 지우지 않는다.
// shop·support·notify 세 모듈의 표를 함께 보므로 모듈 밖 조립에 둔다. 서비스 역할(core_app)로 돈다.
import { type Clock, type Database, type DbTransaction, deleteInBatches, eraseAndRecord, type ErasureBasis, type MaintenanceTask, type RetentionResult, SEPARATED_INQUIRY_TITLE, uuidLowerBound } from '@peaket/platform';
import { sql, type SQL } from 'drizzle-orm';

/** 한 트랜잭션에서 다루는 행 수 1,000 [가정] */
export const RETENTION_BATCH = 1_000;
export const MERCH_RECIPIENT_YEARS = 5;
export const APPEAL_BODY_YEARS = 3;
/** 알림함 보존 1년 [가정](docs/features/notify.md §4.11, ADR-0390) */
export const INBOX_YEARS = 1;
/** 탈퇴 직전의 액세스 토큰으로 늦게 켠 알림까지 지우려고 계정을 하루 [가정] 더 둔다 */
const ACCOUNT_KEEP_MS = 24 * 60 * 60_000;

const idsOf = (r: unknown): string[] => (r as { rows: { id: string }[] }).rows.map((x) => x.id);

/** 도착한 때. 배송 완료를 모르면 보낸 날 + 14일로 본다(shop 모듈 deliveryRetentionOf와 같은 셈) */
const ARRIVED = sql`coalesce(i.delivered_at, i.shipped_at + interval '14 days')`;
const HAS_RECIPIENT = sql`(o.recipient_name is not null or o.recipient_phone is not null or o.delivery_address is not null)`;
/** 결제·환불·반품·분쟁이 끝나지 않은 굿즈 주문 */
const MERCH_OPEN = sql`(
  o.status in ('CREATED', 'AWAITING_DEPOSIT')
  or exists (select 1 from merch_refund r where r.order_id = o.id and r.status in ('REQUESTED', 'CANCEL_PENDING'))
  or exists (select 1 from merch_order_item i where i.order_id = o.id and o.status = 'PAID' and i.status in ('READY', 'LOCKED', 'RETURN_REQUESTED', 'RETURN_RECEIVED', 'DISPUTED')))`;
/** 상품 정산서에 아직 들지 않은 항목이 있다 */
const MERCH_UNSETTLED = sql`exists (select 1 from merch_order_item i where i.order_id = o.id and o.status = 'PAID' and i.statement_id is null and i.status not in ('CANCELLED', 'REFUNDED'))`;
/** 같은 대상의 다른 소명이 결정을 기다린다 */
const APPEAL_OPEN = sql`(o.decided_at is null or o.status = 'SUBMITTED'
  or exists (select 1 from appeal x where x.account_id = o.account_id and x.kind = o.kind and x.target_id = o.target_id and x.status = 'SUBMITTED'))`;

export class WithdrawalRetention {
  constructor(
    private readonly database: Database,
    private readonly clock: Clock,
  ) {}

  /** 탈퇴 사건 처리. 같은 사건을 다시 받아도 같다 */
  handle(accountId: string): Promise<void> {
    return this.database.transaction(async (tx) => {
      await tx.execute(sql`insert into retention.withdrawn_account (account_id, withdrawn_at) values (${accountId}::uuid, ${this.#at()}::timestamptz) on conflict do nothing`);
      await this.#eraseNotifications(tx, [accountId]);
    });
  }

  /** 탈퇴한 뒤 늦게 생긴 푸시 구독·알림 신청·알림함을 다시 지운다 */
  eraseLateNotifications(limit: number): Promise<number> {
    return this.database.transaction(async (tx) => {
      const ids = idsOf(
        await tx.execute(sql`
          select w.account_id::text as id from retention.withdrawn_account w
          where exists (select 1 from push_subscription p where p.account_id = w.account_id) or exists (select 1 from notification_subscription n where n.account_id = w.account_id)
            or exists (select 1 from notification_inbox i where i.account_id = w.account_id)
          limit ${limit}`),
      );
      if (ids.length > 0) await this.#eraseNotifications(tx, ids);
      return ids.length;
    });
  }

  separateRecipients(limit: number): Promise<number> {
    return this.#batch('merch-recipient-separate', 'WITHDRAWAL', sql`
      select o.id::text as id from merch_order o
      where o.account_id in (select account_id from retention.withdrawn_account) and ${HAS_RECIPIENT} and not ${MERCH_OPEN}
        and not exists (select 1 from merch_order_item i where i.order_id = o.id and o.status = 'PAID' and ${ARRIVED} + interval '3 months 1 day' > ${this.#at()}::timestamptz)
      order by o.id limit ${limit} for update of o skip locked`);
  }

  separateAppeals(limit: number): Promise<number> {
    return this.#batch('appeal-body-separate', 'WITHDRAWAL', sql`
      select o.id::text as id from appeal o
      where o.account_id in (select account_id from retention.withdrawn_account) and o.body <> '' and not ${APPEAL_OPEN}
      order by o.id limit ${limit} for update of o skip locked`);
  }

  /** 닫힌 문의만 옮긴다. 열린 문의는 답변이 끝나 닫힌 뒤 다음 정비가 옮긴다. 기한과 보전 표시는 문의 행에 그대로 있다(ADR-0551) */
  separateInquiries(limit: number): Promise<number> {
    return this.#batch('inquiry-text-separate', 'WITHDRAWAL', sql`
      select o.id::text as id from inquiry o
      where o.account_id in (select account_id from retention.withdrawn_account) and o.status = 'CLOSED' and o.title <> ${SEPARATED_INQUIRY_TITLE}
      order by o.id limit ${limit} for update of o skip locked`);
  }

  /** 옮길 것이 남지 않은 계정을 목록에서 뺀다 */
  async forgetSeparated(): Promise<number> {
    const r = await this.database.db.execute(sql`
      delete from retention.withdrawn_account w
      where w.withdrawn_at < ${this.#at(ACCOUNT_KEEP_MS)}::timestamptz
        and not exists (select 1 from merch_order o where o.account_id = w.account_id and ${HAS_RECIPIENT})
        and not exists (select 1 from appeal o where o.account_id = w.account_id and o.body <> '')
        and not exists (select 1 from inquiry o where o.account_id = w.account_id and o.title <> ${SEPARATED_INQUIRY_TITLE})`);
    return r.rowCount ?? 0;
  }

  purgeRecipients(limit: number): Promise<number> {
    const passed = (at: SQL) => this.#passed(at, MERCH_RECIPIENT_YEARS);
    return this.#purge('merch-recipient', limit, {
      table: sql`merch_order`,
      candidates: sql`${HAS_RECIPIENT} or exists (select 1 from retention.merch_order_recipient k where k.order_id = o.id)`,
      due: sql`(${passed(sql`o.ordered_at`)}
        and not exists (select 1 from merch_order_item i where i.order_id = o.id and not ${passed(sql`greatest(o.ordered_at, i.shipped_at, i.delivered_at, i.picked_up_at, i.return_resolved_at)`)})
        and not exists (select 1 from merch_refund r where r.order_id = o.id and not ${passed(sql`r.updated_at`)})
        and not ${MERCH_OPEN} and not ${MERCH_UNSETTLED}
        and not exists (select 1 from retention.record_hold h where h.merch_order_id = o.id))`,
    });
  }

  purgeAppeals(limit: number): Promise<number> {
    return this.#purge('appeal-body', limit, {
      table: sql`appeal`,
      candidates: sql`o.body <> '' or exists (select 1 from retention.appeal_body k where k.appeal_id = o.id)`,
      due: sql`(not ${APPEAL_OPEN} and ${this.#passed(sql`o.decided_at`, APPEAL_BODY_YEARS)} and not exists (select 1 from retention.record_hold h where h.appeal_id = o.id))`,
    });
  }

  /** 만든 지 1년이 지난 알림함 항목. ID가 시간순이라 1년 앞의 ID까지만 훑고(이틀 넉넉히), 날짜는 created_at이 정한다 */
  purgeInbox(limit: number): Promise<number> {
    const boundary = new Date(this.clock.now());
    boundary.setUTCFullYear(boundary.getUTCFullYear() - INBOX_YEARS);
    return this.#batch('notification-inbox-expired', 'RETENTION_EXPIRED', sql`
      select o.id::text as id from notification_inbox o
      where o.id < ${uuidLowerBound(boundary.getTime() + 2 * 24 * 60 * 60_000)}::uuid and ${this.#passed(sql`o.created_at`, INBOX_YEARS)}
      order by o.id limit ${limit} for update of o skip locked`);
  }

  /** 고르고, 잠그고, 잠근 뒤 조건을 다시 본다: 고르는 사이에 표시가 붙거나 환불이 시작된 행은 지우지 않는다 */
  #purge(target: string, limit: number, q: { table: SQL; candidates: SQL; due: SQL }): Promise<number> {
    return this.database.transaction(async (tx) => {
      const locked = idsOf(await tx.execute(sql`select o.id::text as id from ${q.table} o where (${q.candidates}) and ${q.due} order by o.id limit ${limit} for update of o skip locked`));
      if (locked.length === 0) return 0;
      const ids = idsOf(await tx.execute(sql`select o.id::text as id from ${q.table} o where o.id = any(${sql.param(locked)}::uuid[]) and ${q.due}`));
      if (ids.length > 0) await eraseAndRecord(tx, this.clock, { service: 'core-svc', target, basis: 'RETENTION_EXPIRED', refs: ids, erasedAt: this.clock.now() });
      return ids.length;
    });
  }

  #batch(target: string, basis: ErasureBasis, select: SQL): Promise<number> {
    return this.database.transaction(async (tx) => {
      const ids = idsOf(await tx.execute(select));
      if (ids.length > 0) await eraseAndRecord(tx, this.clock, { service: 'core-svc', target, basis, refs: ids, erasedAt: this.clock.now() });
      return ids.length;
    });
  }

  async #eraseNotifications(tx: DbTransaction, accountIds: readonly string[]): Promise<void> {
    // 지울 것이 없어도 적는다: 탈퇴 전에 스스로 끈 알림이 백업에는 있을 수 있다(ADR-0555)
    for (const target of ['push-subscription', 'notification-subscription', 'notification-inbox']) {
      await eraseAndRecord(tx, this.clock, { service: 'core-svc', target, basis: 'WITHDRAWAL', refs: accountIds, erasedAt: this.clock.now() });
    }
  }

  #passed(at: SQL, years: number): SQL {
    return sql`(${at} at time zone 'UTC' + make_interval(years => ${years}::int)) at time zone 'UTC' <= ${this.#at()}::timestamptz`;
  }

  #at(agoMs = 0): string {
    return new Date(this.clock.now() - agoMs).toISOString();
  }
}

export function withdrawalRetentionTasks(database: Database, clock: Clock): MaintenanceTask[] {
  const store = new WithdrawalRetention(database, clock);
  const batches = (run: (limit: number) => Promise<number>, signal: AbortSignal | undefined, ignoreWindow: boolean): Promise<RetentionResult> =>
    deleteInBatches(clock, run, { batchSize: RETENTION_BATCH, ignoreWindow, ...(signal ? { signal } : {}) });
  const purge = (name: string, run: (limit: number) => Promise<number>): MaintenanceTask => ({
    name,
    when: 'window',
    run: async (signal) => {
      const r = await batches(run, signal, false);
      if (r.stopped === 'window') throw new Error(`정비 시간이 끝나 ${name}을 멈췄다(지운 행 ${r.deleted}). 다음에 이어 한다`);
      return r;
    },
  });
  return [
    {
      name: 'withdrawal-separate',
      when: 'daily',
      run: async (signal) => {
        const late = await batches((n) => store.eraseLateNotifications(n), signal, true);
        const recipients = await batches((n) => store.separateRecipients(n), signal, true);
        const appeals = await batches((n) => store.separateAppeals(n), signal, true);
        const inquiries = await batches((n) => store.separateInquiries(n), signal, true);
        const done = [late, recipients, appeals, inquiries].every((r) => r.stopped === 'done');
        return { late: late.deleted, recipients: recipients.deleted, appeals: appeals.deleted, inquiries: inquiries.deleted, forgotten: done ? await store.forgetSeparated() : 0 };
      },
    },
    purge('notification-inbox-retention', (n) => store.purgeInbox(n)),
    purge('merch-recipient-retention', (n) => store.purgeRecipients(n)),
    purge('appeal-body-retention', (n) => store.purgeAppeals(n)),
  ];
}

/**
 * 부정 예매 소명 알림 상태 한 묶음을 지운다(ADR-0558, docs/data.md fraud_appeal_notice). 정비 역할로 돈다.
 * 지울 때(purge_after)가 지났어도 사건이 끝나지 않았거나 결정을 기다리는 소명이 있으면 남긴다: 전달 기록이 없으면 조치가 막힌다(ADR-0585).
 */
export function purgeFraudAppealNotices(database: Database, clock: Clock, limit: number): Promise<number> {
  return database.transaction(async (tx) => {
    const refs = idsOf(
      await tx.execute(sql`
        select n.account_id::text || ':' || n.case_id::text as id from fraud_appeal_notice n
        where n.case_ended and n.purge_after < ${new Date(clock.now()).toISOString()}::timestamptz
          and not exists (select 1 from appeal a where a.account_id = n.account_id and a.kind = 'FRAUD_CASE' and a.target_id = n.case_id::text and a.status = 'SUBMITTED')
        order by n.purge_after limit ${limit}`),
    );
    if (refs.length > 0) await eraseAndRecord(tx, clock, { service: 'core-svc', target: 'fraud-appeal-notice', basis: 'RETENTION_EXPIRED', refs, erasedAt: clock.now() }, 'function');
    return refs.length;
  });
}
