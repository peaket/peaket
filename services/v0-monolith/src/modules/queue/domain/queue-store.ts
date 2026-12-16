// 대기열 저장 포트(어댑터는 Redis Lua). 시각은 부르는 쪽이 주입한 시계로 넘긴다.
import type { AdmitResult, EnterResult, PersonPlace, QueueConfig, QueueSnapshot, ServingLogEntry, TickResult } from './queue.js';

export const QUEUE_STORE = Symbol.for('peaket.v0.queue.store');

export interface QueueStore {
  /** 회차를 연다(다시 부르면 설정만 바꾼다). 연 회차만 입장 루프가 돈다 */
  open(eventId: string, config: QueueConfig): Promise<void>;
  /** 입장 루프가 돌 회차 목록. 형식이 틀린 ID는 빼고 정렬해 돌려준다 */
  openEventIds(): Promise<string[]>;
  /** 줄을 선다. 같은 pid가 이미 기다리거나 입장했으면 그 결과를 돌려준다 */
  enter(eventId: string, pid: string, nowMs: number, graceMs: number): Promise<EnterResult>;
  /** 조회만 한다(바꾸지 않는다). 연 회차가 아니면 null */
  read(eventId: string, pid: string): Promise<{ queue: QueueSnapshot; place: PersonPlace } | null>;
  /** 기다리는 줄과 차례 기록에서 지운다(입장 기록은 남긴다) */
  cancel(eventId: string, pid: string): Promise<void>;
  /** 차례가 온 사람의 입장을 확정한다. 만료·판매 종료면 그 결과를 돌려준다 */
  admit(eventId: string, pid: string, nowMs: number, graceMs: number): Promise<AdmitResult>;
  /** 1초 칸 하나를 맡아 정한 수만큼 부른다(복제본이 겹쳐도 한 번만) */
  tick(eventId: string, nowMs: number): Promise<TickResult>;
  /** 1초 칸 기록(오래된 것부터) */
  servingLog(eventId: string): Promise<ServingLogEntry[]>;
  /** 그 회차에 입장한 사람인지(좌석 v0가 묻는다, §13 동작 5) */
  isAdmitted(eventId: string, pid: string): Promise<boolean>;
}
