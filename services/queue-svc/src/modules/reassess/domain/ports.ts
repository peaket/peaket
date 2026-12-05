// 재평가 대기 격리의 저장소 포트(F-04-21-consume, 계획 §4.4·§4.6).
// 조회는 사람 슬롯(q:dup·q:adm), 격리 쓰기는 회차 슬롯(removed·verify·seq·serving·reassess·reassess_meta)만 쓴다.
import type { IsolationApplied, ReassessPattern, WaitingLookup } from './reassess.js';

export const WAITING_ISOLATION_STORE = Symbol('queue.WaitingIsolationStore');

export interface WaitingIsolationStore {
  /** q:adm이 있거나 대기 중이 아니면 NOT_WAITING. 번호 기록에 대기표 해시가 없어도 NOT_WAITING이다 */
  lookup(i: { eventId: string; pid: string }): Promise<WaitingLookup>;
  /** 회차 슬롯 Lua 하나에서 10분 칸·지금 대기 인원·상한을 보고 격리한다 */
  apply(i: {
    eventId: string;
    eventKey: string;
    pattern: ReassessPattern;
    seq: number;
    fieldHash: string;
    nowMs: number;
  }): Promise<IsolationApplied>;
  /** apply 뒤 대기가 끝났을 때 verify·eventKey 표시를 되돌린다(removed 비트는 둔다) */
  compensate(i: { eventId: string; eventKey: string; fieldHash: string; writtenVerify: string }): Promise<void>;
}
