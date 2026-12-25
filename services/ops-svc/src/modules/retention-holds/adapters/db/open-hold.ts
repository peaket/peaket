// ops DB의 법정 기록을 지우는 정비가 보는 보전 표시(ADR-0586). 표시의 원본은 retention_hold 하나이고 기록 쪽에는 따로 적지 않는다.
// 거는 중(SETTING)과 푸는 중(RELEASING)도 걸린 것으로 본다. 조건은 부분 유일 색인 retention_hold_open_uq와 같다.
import type { DbTransaction } from '@peaket/platform';
import { type SQL, sql } from 'drizzle-orm';

export const openHoldOn = (kind: 'DATA_REQUEST' | 'NOTICE', id: SQL): SQL =>
  sql`exists (select 1 from retention_hold h where h.target_kind = ${kind} and h.target_id = ${id} and h.status in ('SETTING', 'ACTIVE', 'RELEASE_REQUESTED', 'RELEASING'))`;

/** 표시를 거는 일과 지우는 정비가 서로 기다린다. 트랜잭션이 끝나면 풀린다 */
export const lockLegalRecordHolds = (tx: Pick<DbTransaction, 'execute'>) => tx.execute(sql`select pg_advisory_xact_lock(hashtext('legal-record-hold'))`);
