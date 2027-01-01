// OPS-190 사람별 대기 기록 기록기(ADR-0398). 원장에서 집어 간 대기만 사건으로 만들고, 파드마다 초당 2,000건으로 나눠 보낸다.
// 원장·텔레메트리 실패는 업무 경로로 던지지 않는다. 버린 수는 onDropped로 세고, 남은 한계는 ADR-0398에 있다.
import type { Clock } from '@peaket/platform';
import { queueEntryRecordOf, type QueueEntryEnd, type QueueEntryEndReason, type QueueEntryRecord } from '../domain/queue-entry-record.js';
import type { QueueEntryLedger } from '../domain/ports.js';

/** Avro 인코더·TelemetrySink를 감싼 출구. false면 버퍼·생산자 때문에 버린 것이다 */
export interface QueueEntryRecordSink {
  offer(record: QueueEntryRecord): boolean;
}

export interface QueueEntryRecorderOptions {
  readonly ledger: QueueEntryLedger;
  readonly sink: QueueEntryRecordSink;
  readonly clock: Clock;
  readonly onDropped?: (count: number) => void;
  /** 번호를 받은 대기가 입장 없이 끝났다(차례를 놓침·매진·판매 종료·차단). 원장에서 집어 간 파드 하나만 부른다. 취소·중복은 그 일을 한 곳이 따로 센다 */
  readonly onWaitEnded?: (eventId: string) => void;
  readonly logger?: { warn(obj: object, msg?: string): void };
  /** 파드마다 초당 보내는 수 [가정](docs/streaming.md §8) */
  readonly perSecond?: number;
  readonly tickMs?: number;
  /** 메모리에 들고 있는 최대 기록 수. 넘으면 버린다 */
  readonly queueLimit?: number;
}

/** 이 기록기가 끝을 처음 아는 까닭 */
const ENDED_HERE: ReadonlySet<QueueEntryEndReason> = new Set(['NO_CONFIRM', 'SOLD_OUT', 'SALE_END', 'BLOCKED']);

export class QueueEntryRecorder {
  readonly #perSecond: number;
  readonly #tickMs: number;
  readonly #perTick: number;
  readonly #limit: number;
  readonly #queue: QueueEntryRecord[] = [];
  #timer: NodeJS.Timeout | undefined;

  constructor(private readonly o: QueueEntryRecorderOptions) {
    this.#perSecond = o.perSecond ?? 2_000;
    this.#tickMs = o.tickMs ?? 100;
    this.#perTick = Math.max(1, Math.floor((this.#perSecond * this.#tickMs) / 1000));
    this.#limit = o.queueLimit ?? 50_000;
  }

  /** 원장에서 한 대기를 집어 사건으로 만든다. 이미 다른 경로가 끝냈으면 false */
  async endOne(eventId: string, queueEntryId: string, end: QueueEntryEnd): Promise<boolean> {
    const meta = await this.o.ledger.claimOne(eventId, queueEntryId);
    if (!meta) return false;
    await this.#end(meta, end);
    return true;
  }

  /** 번호가 maxNumber 이하인 대기를 limit×batches까지 집어 사건으로 만든다. 남은 것은 다음 틱이 이어서 한다 */
  async endMany(i: { eventId: string; reason: Exclude<QueueEntryEndReason, 'LEFT' | 'NO_CONFIRM' | 'BLOCKED' | 'DUPLICATE'>; atMs: number; maxNumber: number | null; limit?: number; batches?: number }): Promise<number> {
    const limit = i.limit ?? 500;
    let total = 0;
    for (let b = 0; b < (i.batches ?? 4); b += 1) {
      const metas = await this.o.ledger.claimMany({ eventId: i.eventId, maxNumber: i.maxNumber, limit });
      for (const meta of metas) {
        if (await this.#admitted(meta.eventId, meta.pid)) continue;
        await this.#end(meta, { atMs: i.atMs, reason: i.reason });
      }
      total += metas.length;
      if (metas.length < limit) break;
    }
    return total;
  }

  /** 만료 후보에서 지난 대기를 NO_CONFIRM으로 끝낸다 */
  async endDue(eventId: string, nowMs: number, limit = 500): Promise<number> {
    const metas = await this.o.ledger.claimDue({ eventId, nowMs, limit });
    let ended = 0;
    for (const meta of metas) {
      if (await this.#admitted(meta.eventId, meta.pid)) continue;
      await this.#end(meta, { atMs: nowMs, reason: 'NO_CONFIRM' });
      ended += 1;
    }
    return ended;
  }

  /**
   * serving이 지난 대기를 본다. 15분이 지났으면 NO_CONFIRM으로 끝내고, 아직이면 만료 후보에 넣는다.
   * 차례 시각을 모르는 대기(serving_log에 칸이 없다)는 건드리지 않는다.
   */
  async sweepPastServing(eventId: string, serving: number, graceMs: number, nowMs: number, expireAtMs: number, limit = 500): Promise<number> {
    const metas = await this.o.ledger.pastServing({ eventId, serving, limit });
    let ended = 0;
    for (const meta of metas) {
      if (await this.#admitted(eventId, meta.pid)) {
        await this.o.ledger.claimOne(eventId, meta.queueEntryId);
        continue;
      }
      if (meta.number === null) continue;
      const turnAt = await this.o.ledger.turnAt(eventId, meta.number);
      if (turnAt === undefined) continue;
      if (nowMs - turnAt > graceMs) {
        if (await this.endOne(eventId, meta.queueEntryId, { atMs: nowMs, reason: 'NO_CONFIRM', turnAtMs: turnAt })) ended += 1;
      } else {
        await this.o.ledger.markDue({ eventId, queueEntryId: meta.queueEntryId, dueAtMs: turnAt + graceMs, expireAtMs });
      }
    }
    return ended;
  }

  /** 만료 후보에 이미 들어간 대기까지 포함해 지난 것을 끝낸다 */
  async sweep(eventId: string, i: { nowMs: number; graceMs: number; serving: number; saleEnded: boolean; soldOutLastNumber?: number; expireAtMs: number }): Promise<number> {
    let ended = 0;
    if (i.saleEnded) ended += await this.endMany({ eventId, reason: 'SALE_END', atMs: i.nowMs, maxNumber: null });
    else if (i.soldOutLastNumber !== undefined) ended += await this.endMany({ eventId, reason: 'SOLD_OUT', atMs: i.nowMs, maxNumber: i.soldOutLastNumber });
    ended += await this.sweepPastServing(eventId, i.serving, i.graceMs, i.nowMs, i.expireAtMs);
    ended += await this.endDue(eventId, i.nowMs);
    return ended;
  }

  start(): void {
    if (this.#timer) return;
    this.#timer = setInterval(() => this.flush(), this.#tickMs);
    this.#timer.unref?.();
  }

  /** 큐에서 perTick개를 꺼내 sink에 넣는다. 시험은 직접 부른다 */
  flush(): number {
    let sent = 0;
    for (let i = 0; i < this.#perTick && this.#queue.length > 0; i += 1) {
      const record = this.#queue.shift()!;
      try {
        if (this.o.sink.offer(record)) sent += 1;
        else this.o.onDropped?.(1);
      } catch (err) {
        this.o.onDropped?.(1);
        this.o.logger?.warn({ err: err instanceof Error ? err.message : String(err) }, 'QueueEntryRecord 전송 실패');
      }
    }
    return sent;
  }

  /** 종료 때 남은 큐를 모두 sink에 넣는다. sink 쪽 버퍼가 차면 그 수만큼 버린다 */
  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = undefined;
    while (this.#queue.length > 0) this.flush();
  }

  /** 시험·지표: 아직 보내지 않은 수 */
  size(): number {
    return this.#queue.length;
  }

  async #end(meta: Parameters<typeof queueEntryRecordOf>[0], end: QueueEntryEnd): Promise<void> {
    // 로비 참가자는 원장에 번호가 없어도 오픈 때 모두 번호를 받는다. 번호 없는 묶음 참가는 진입으로 센 적이 없다
    const numbered = meta.number !== null || meta.entryMode === 'LOBBY';
    if (numbered && end.reason !== null && ENDED_HERE.has(end.reason)) this.o.onWaitEnded?.(meta.eventId);
    this.#enqueue(await this.#recordOf(meta.eventId, meta, end));
  }

  /** 입장 여부 확인 실패는 '아직 입장하지 않음'으로 본다(원장에서 이미 집어 간 기록을 잃지 않게) */
  async #admitted(eventId: string, pid: string): Promise<boolean> {
    try {
      return await this.o.ledger.admitted(eventId, pid);
    } catch {
      return false;
    }
  }

  async #recordOf(eventId: string, meta: Parameters<typeof queueEntryRecordOf>[0], end: QueueEntryEnd): Promise<QueueEntryRecord> {
    // 원장에서 이미 집어 간 뒤의 보조 읽기 실패로 사건을 잃지 않는다. 검증 경로·차례 시각은 없으면 계약의 null/기본값으로 둔다
    let verifyState = end.verifyState;
    if (verifyState === undefined && meta.verificationRequired) {
      try {
        verifyState = await this.o.ledger.verifyState(eventId, meta.tokenHash);
      } catch {
        verifyState = undefined;
      }
    }
    let turnAtMs = end.turnAtMs;
    if (turnAtMs === undefined && meta.number !== null) {
      try {
        turnAtMs = await this.o.ledger.turnAt(eventId, meta.number);
      } catch {
        turnAtMs = undefined;
      }
    }
    return queueEntryRecordOf(meta, { ...end, ...(verifyState !== undefined ? { verifyState } : {}), ...(turnAtMs !== undefined ? { turnAtMs } : {}) });
  }

  #enqueue(record: QueueEntryRecord): void {
    if (this.#queue.length >= this.#limit) {
      this.o.onDropped?.(1);
      return;
    }
    this.#queue.push(record);
  }
}
