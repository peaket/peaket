// OPS-190 사람별 대기 원장 포트(ADR-0398). queue-svc는 DB가 없어 Redis 원장을 쓰고, 종료는 집어 간 쪽만 사건을 낸다.
import type { QueueEntryMeta } from '../domain/queue-entry-record.js';

export interface QueueEntryLedger {
  /** entryidx·entrymeta·entrydue에서 한 대기를 원자적으로 집어 메타를 돌려준다. 없으면 null */
  claimOne(eventId: string, queueEntryId: string): Promise<QueueEntryMeta | null>;
  /** 번호가 maxNumber 이하인 대기를 limit개까지 집어 메타를 돌려준다. maxNumber가 null이면 전부 */
  claimMany(i: { eventId: string; maxNumber: number | null; limit: number }): Promise<QueueEntryMeta[]>;
  /** 차례가 온 대기를 만료 후보에 넣는다(이미 있으면 그대로) */
  markDue(i: { eventId: string; queueEntryId: string; dueAtMs: number; expireAtMs: number }): Promise<void>;
  /** 만료 후보에서 지난 대기를 limit개까지 집어 메타를 돌려준다 */
  claimDue(i: { eventId: string; nowMs: number; limit: number }): Promise<QueueEntryMeta[]>;
  /** entryidx에서 번호가 serving 이하인 대기를 limit개까지 읽는다(집어 가지 않는다) */
  pastServing(i: { eventId: string; serving: number; limit: number }): Promise<QueueEntryMeta[]>;
  /** 회차의 남은 원장 수(시험·지표) */
  size(eventId: string): Promise<number>;
  /** 회차 스위퍼 잠금. 잡았으면 true */
  lock(eventId: string, ttlMs: number): Promise<boolean>;
  serving(eventId: string): Promise<number>;
  /** notice의 soldOutLastSeq(매진 때 마지막 발급 번호). 없으면 undefined */
  soldOutLastSeq(eventId: string): Promise<number | undefined>;
  /** 내 번호 이상인 첫 serving_log 칸의 시각(ms). 없으면 undefined */
  turnAt(eventId: string, number: number): Promise<number | undefined>;
  /** q:{event:E}:verify의 상태(VERIFYING·PASSED·BLOCKED·ORPHAN). 없으면 undefined */
  verifyState(eventId: string, tokenHash: string): Promise<string | undefined>;
  /** 그 사람이 이미 입장했는가(q:adm). 원장 삭제가 실패한 뒤 스위퍼가 만료로 잘못 끝내지 않게 본다 */
  admitted(eventId: string, pid: string): Promise<boolean>;
}

export const QUEUE_ENTRY_LEDGER = Symbol('queue.QueueEntryLedger');
export const QUEUE_ENTRY_RECORDER = Symbol('queue.QueueEntryRecorder');
