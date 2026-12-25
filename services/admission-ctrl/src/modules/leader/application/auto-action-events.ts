// 자동 감축을 운영 명령 기록에 남기는 사건(asyncapi ops.command-events, docs/features/control-tower.md §4 5번, ADR-0340 결정 6, ADR-0572).
// 감축 하나마다 두 건을 차례로 보낸다: AUTO_ACTION(행위자 SYSTEM의 명령 1)과, 이미 적용했다는 COMMAND_RESULT(ACKED).
// 감축은 이미 저장소에 적용됐다. 기록을 보내지 못해도 감축과 리더 주기를 막지 않는다: 메모리 줄에 두고 뒤에서 보내며, 끝내 못 보내면 버리고 센다.
import { createHash } from 'node:crypto';
import type { Decrease } from '../domain/aimd.js';

export const COMMAND_EVENTS_TOPIC = 'ops.command-events';
/** 받는 쪽(ops-svc)의 명령 1 안전 범위(control-tower §3). 이 밖의 값은 받는 쪽이 거절하므로 보내지 않고 센다 */
const TARGET_MIN = 1_000;
const TARGET_MAX = 8_000;
/** 보내지 못한 감축을 기다리게 두는 수 [가정]. 회차마다 감축은 35초에 한 번쯤이라 몇 분의 장애를 견딘다 */
const QUEUE_MAX = 200;
/** 감축 하나를 다시 보내는 횟수와 간격 [가정]: 1초에서 두 배씩 30초까지, 모두 합쳐 약 4분 */
const ATTEMPTS = 12;
const RETRY_FIRST_MS = 1_000;
const RETRY_MAX_MS = 30_000;

export interface AutoActionProducer {
  connect(): Promise<void>;
  send(record: { topic: string; messages: { key: string; value: Buffer }[] }): Promise<unknown>;
  disconnect(): Promise<void>;
}

/** sent 보냈다 · dropped 끝내 못 보냈거나 줄이 찼다 · out_of_range 받는 쪽 범위 밖이라 보내지 않았다 */
export type AutoActionResult = 'sent' | 'dropped' | 'out_of_range';

export interface AppliedDecrease {
  eventId: string;
  /** 리더 세대와 적용한 시각. 같은 감축은 다시 보내도 같은 열쇠라 받는 쪽이 한 번만 적는다 */
  generation: number;
  atMs: number;
  decrease: Decrease;
}

const REASON: Record<Exclude<Decrease['reason'], 'operator'>, string> = {
  aimd: '뒤쪽 서비스가 느려지거나 오류가 늘어 입장 목표를 줄였습니다(AIMD)',
  budget_alert: '에러 버짓이 빠르게 줄어 입장 목표를 줄였습니다(소진 경보)',
  budget_50: '에러 버짓을 절반 써서 입장 목표를 줄였습니다',
  pg_cap: '결제사가 받을 수 있는 양에 맞춰 입장 목표를 줄였습니다',
  seat_store: '좌석 저장소가 느려져 입장 목표를 줄였습니다',
};

/** 받는 쪽(ops-svc commandIdOfEventKey)과 같은 식. 결과 사건이 가리킬 명령 ID를 미리 안다 */
export function commandIdOfEventKey(eventKey: string): string {
  const h = createHash('sha256').update(`ops-command:${eventKey}`).digest();
  h[6] = (h[6]! & 0x0f) | 0x40;
  h[8] = (h[8]! & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

/** 감축 하나의 두 사건. 운영자가 한 감축(operator)과 받는 쪽 범위 밖의 감축은 null이다 */
export function autoActionMessages(a: AppliedDecrease): { key: string; value: Buffer }[] | 'operator' | 'out_of_range' {
  const d = a.decrease;
  if (d.reason === 'operator') return 'operator';
  if (d.to < TARGET_MIN || d.from > TARGET_MAX || d.to >= d.from) return 'out_of_range';
  const eventKey = `admission-ctrl:${a.eventId}:${a.generation}:${a.atMs}:${d.reason}${d.journey ? `:${d.journey}` : ''}`;
  const commandId = commandIdOfEventKey(eventKey);
  const at = new Date(a.atMs).toISOString();
  // '노출 줄이기'는 결제사 쪽 문제로 결제 예산이 줄 때의 감축이다(control-tower §4, ADR-0126)
  const reason = `${REASON[d.reason]}${d.journey ? `. 여정: ${d.journey}` : ''}${d.exposure ? '. 노출 줄이기' : ''}`;
  const json = (v: unknown) => Buffer.from(JSON.stringify(v), 'utf8');
  return [
    { key: commandId, value: json({ eventKey, kind: 'AUTO_ACTION', type: 'ADMISSION_TARGET', params: { eventId: a.eventId, target: d.to, fromTarget: d.from }, reason, occurredAt: at }) },
    { key: commandId, value: json({ eventKey: `${eventKey}:ack`, kind: 'COMMAND_RESULT', commandId, status: 'ACKED', ackedAt: at, occurredAt: at }) },
  ];
}

export interface AutoActionEventsOptions {
  /** 없으면(local·ci에서 브로커 없음) 보내지 않고 dropped로 센다 */
  make?: () => AutoActionProducer;
  onResult(result: AutoActionResult): void;
  onError?(err: unknown, eventKeyCount: number): void;
  sleep?(ms: number): Promise<void>;
}

/** 감축 기록을 차례로 보내는 줄. offer는 기다리지 않고 던지지 않는다 */
export class AutoActionEvents {
  readonly #queue: { key: string; value: Buffer }[][] = [];
  #producer: AutoActionProducer | undefined;
  #running: Promise<void> | undefined;
  #closed = false;
  #wake: (() => void) | undefined;

  constructor(private readonly o: AutoActionEventsOptions) {}

  offer(a: AppliedDecrease): void {
    const m = autoActionMessages(a);
    if (m === 'operator') return;
    if (m === 'out_of_range') return this.o.onResult('out_of_range');
    if (!this.o.make || this.#closed || this.#queue.length >= QUEUE_MAX) return this.o.onResult('dropped');
    this.#queue.push(m);
    this.#running ??= this.#drain().finally(() => {
      this.#running = undefined;
    });
  }

  /** 남은 기록을 withinMs 안에서만 더 보내 보고 닫는다. 남으면 버린 것으로 센다 */
  async close(withinMs: number): Promise<void> {
    this.#closed = true;
    this.#wake?.();
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([this.#running ?? Promise.resolve(), new Promise((r) => (timer = setTimeout(r, withinMs)))]);
    clearTimeout(timer);
    for (const _ of this.#queue.splice(0)) this.o.onResult('dropped');
    const p = this.#producer;
    this.#producer = undefined;
    await p?.disconnect().catch(() => undefined);
  }

  async #drain(): Promise<void> {
    for (let next = this.#queue[0]; next !== undefined; next = this.#queue[0]) {
      const sent = await this.#sendWithRetry(next);
      // close가 줄을 비웠으면(이미 버린 것으로 셌다) 다시 세지 않는다
      if (this.#queue[0] !== next) return;
      this.#queue.shift();
      this.o.onResult(sent ? 'sent' : 'dropped');
    }
  }

  async #sendWithRetry(messages: { key: string; value: Buffer }[]): Promise<boolean> {
    for (let n = 1; n <= ATTEMPTS; n += 1) {
      try {
        // 연결에 실패한 객체로는 다시 잇지 못한다. 실패하면 버리고 새로 만든다
        this.#producer ??= await this.#connect();
        await this.#producer.send({ topic: COMMAND_EVENTS_TOPIC, messages });
        return true;
      } catch (err) {
        this.o.onError?.(err, this.#queue.length);
        const broken = this.#producer;
        this.#producer = undefined;
        await broken?.disconnect().catch(() => undefined);
        // 닫는 중이면 한 번만 더 해 보지 않고 멈춘다(파드 종료를 붙잡지 않는다)
        if (this.#closed || n === ATTEMPTS) return false;
        await this.#pause(Math.min(RETRY_MAX_MS, RETRY_FIRST_MS * 2 ** (n - 1)));
      }
    }
    return false;
  }

  async #connect(): Promise<AutoActionProducer> {
    const p = this.o.make!();
    try {
      await p.connect();
      return p;
    } catch (err) {
      await p.disconnect().catch(() => undefined);
      throw err;
    }
  }

  async #pause(ms: number): Promise<void> {
    if (this.o.sleep) return this.o.sleep(ms);
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, ms);
      this.#wake = () => {
        clearTimeout(timer);
        resolve();
      };
    });
    this.#wake = undefined;
  }
}
