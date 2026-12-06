// CIFIX-f025: 시험용 Outbox INSERT 실패 트리거.
// f025-apply-check와 outbox-trigger.int.test가 같은 구현을 쓴다(트리거 이름·함수 이름·예외 문구는 기존 시험 그대로다).
// 릴레이(startOpsRelay)가 도는 동안 부모 outbox에 트리거 DDL을 하면, DDL이 파티션마다 ACCESS EXCLUSIVE를 잡는 차례와
// 릴레이 청구 트랜잭션(부모·모든 파티션 ROW SHARE, FOR UPDATE)의 파티션 잠금 차례가 엇갈려 deadlock(40P01)이 난다.
// 그래서 DDL을 한 트랜잭션으로 묶고 부모 표를 먼저 잠근다: 릴레이 청구 트랜잭션이 끝난 뒤에만 DDL이 돌아 엇갈리지 않는다.
import type { Client as PgClient } from 'pg';

export interface OutboxTriggerOptions {
  /** 트리거 이름(기본 f025_fail_outbox) */
  readonly trigger?: string;
  /** 트리거 함수 이름(기본 f025_fail_outbox) */
  readonly fn?: string;
}

const DEFAULT_TRIGGER = 'f025_fail_outbox';
const DEFAULT_FN = 'f025_fail_outbox';
const OUTBOX_TRIGGER_FAILURE = 'f025 outbox down';

/** 식별자는 따옴표로 감싼다(시험에서 정한 이름만 받는다) */
const ident = (name: string): string => {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error(`식별자가 아니다: ${name}`);
  return `"${name}"`;
};

/** 부모 표를 먼저 잠그고 DDL을 한 트랜잭션으로 한다. 실패하면 되돌린다 */
async function outboxDdl(client: Pick<PgClient, 'query'>, statements: readonly string[]): Promise<void> {
  await client.query('begin');
  try {
    // 릴레이 청구 트랜잭션은 부모 outbox에 ROW SHARE를 먼저 잡는다. 부모를 먼저 잠그면 그 트랜잭션이
    // 끝난 뒤에만 DDL이 돌아, 파티션 ACCESS EXCLUSIVE 차례가 릴레이의 파티션 잠금 차례와 엇갈리지 않는다
    await client.query('lock table outbox in access exclusive mode');
    for (const statement of statements) await client.query(statement);
    await client.query('commit');
  } catch (e) {
    await client.query('rollback').catch(() => undefined);
    throw e;
  }
}

/** Outbox INSERT가 실패하는 트리거를 건다(걸려 있으면 함수만 바뀐다) */
export async function failOutbox(client: Pick<PgClient, 'query'>, o: OutboxTriggerOptions = {}): Promise<void> {
  const trigger = o.trigger ?? DEFAULT_TRIGGER;
  const fn = o.fn ?? DEFAULT_FN;
  await outboxDdl(client, [
    `CREATE OR REPLACE FUNCTION ${ident(fn)}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION '${OUTBOX_TRIGGER_FAILURE}'; END $$`,
    `CREATE TRIGGER ${ident(trigger)} BEFORE INSERT ON outbox FOR EACH ROW EXECUTE FUNCTION ${ident(fn)}()`,
  ]);
}

/** 트리거를 거둔다(없어도 된다) */
export async function healOutbox(client: Pick<PgClient, 'query'>, o: OutboxTriggerOptions = {}): Promise<void> {
  await outboxDdl(client, [`DROP TRIGGER IF EXISTS ${ident(o.trigger ?? DEFAULT_TRIGGER)} ON outbox`]);
}
