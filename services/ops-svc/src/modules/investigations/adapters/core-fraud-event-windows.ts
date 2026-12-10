// F-04-19 후보 계산 스케줄러의 회차 창 원천(동결 로컬, LCH-330).
// core-svc 내부 `GET /internal/v1/events/onsale-opens`로 최근 판매가 열린 회차를 찾고,
// 회차마다 `GET /internal/v1/events/{eventId}/sale-config`(HttpCoreSaleSchedule)로 판매 종료를 읽는다.
// 실제 ClickHouse·S3는 이 어댑터가 아니라 inv-forensics CLI가 읽는다(T4). 여기서는 회차 목록만 다룬다.
import type { ExternalHttpClient } from '@peaket/platform';
import type { FraudEventWindow, FraudEventWindows } from '../domain/ports.js';
import type { SaleScheduleSource } from '../../readiness/index.js';

/** 판매가 열린 회차를 찾는 뒤 보기 [가정]. 콘서트 판매는 보통 이보다 짧다. */
export const FRAUD_EVENT_LOOKBACK_MS = 180 * 86_400_000;
export const FRAUD_EVENT_WINDOWS_TIMEOUT_MS = 5_000;
/** core의 onsale-opens는 200행을 넘으면 400이다. 30일씩 나눠 묻고, 그래도 넘으면 반으로 쪼갠다. */
const FRAUD_EVENT_CHUNK_MS = 30 * 86_400_000;

export class FraudEventWindowsUnavailable extends Error {
  override readonly name = 'FraudEventWindowsUnavailable';
}

/** 응답 `{items:[{eventId, opensAt}]}`에서 회차 ID와 판매 시작만 꺼낸다. 모양이 틀리면 던진다. */
export function onsaleOpensOf(body: unknown): { eventId: string; opensAtMs: number }[] {
  if (typeof body !== 'object' || body === null) throw new FraudEventWindowsUnavailable('onsale-opens 응답이 객체가 아니다');
  const items = (body as Record<string, unknown>).items;
  if (!Array.isArray(items)) throw new FraudEventWindowsUnavailable('onsale-opens 응답에 items가 없다');
  const out: { eventId: string; opensAtMs: number }[] = [];
  for (const item of items) {
    if (typeof item !== 'object' || item === null) throw new FraudEventWindowsUnavailable('onsale-opens 항목이 객체가 아니다');
    const r = item as Record<string, unknown>;
    if (typeof r.eventId !== 'string' || r.eventId.length === 0) throw new FraudEventWindowsUnavailable('onsale-opens 항목에 eventId가 없다');
    const opensAtMs = typeof r.opensAt === 'string' ? Date.parse(r.opensAt) : Number.NaN;
    if (!Number.isFinite(opensAtMs)) throw new FraudEventWindowsUnavailable('onsale-opens 항목의 opensAt이 ISO 8601이 아니다');
    out.push({ eventId: r.eventId, opensAtMs });
  }
  return out;
}

export class CoreFraudEventWindows implements FraudEventWindows {
  constructor(
    private readonly d: {
      readonly client: Pick<ExternalHttpClient, 'request'>;
      readonly schedule: Pick<SaleScheduleSource, 'get'>;
      readonly limitPerPerson: number;
      readonly internalToken?: string;
      readonly lookbackMs?: number;
    },
  ) {}

  async #fetch(fromMs: number, toMs: number): Promise<{ eventId: string; opensAtMs: number }[]> {
    let res: Response;
    try {
      res = await this.d.client.request({
        method: 'GET',
        path: '/internal/v1/events/onsale-opens',
        query: { from: new Date(fromMs).toISOString(), to: new Date(toMs).toISOString() },
        headers: this.d.internalToken ? { 'x-peaket-internal-token': this.d.internalToken } : {},
        timeoutCapMs: FRAUD_EVENT_WINDOWS_TIMEOUT_MS,
      });
    } catch (err) {
      throw new FraudEventWindowsUnavailable(err instanceof Error ? err.message : 'onsale-opens 요청 실패');
    }
    if (res.ok) return onsaleOpensOf(await res.json().catch(() => undefined));
    // 200행 상한(400 too-many-rows)이면 같은 구간을 반으로 쪼개 다시 읽는다. 하루보다 잘게는 쪼개지 않는다.
    if (res.status === 400 && toMs - fromMs > 86_400_000) {
      const mid = fromMs + Math.floor((toMs - fromMs) / 2);
      const [left, right] = await Promise.all([this.#fetch(fromMs, mid), this.#fetch(mid, toMs)]);
      return [...left, ...right];
    }
    throw new FraudEventWindowsUnavailable(`onsale-opens ${res.status}`);
  }

  async list(nowMs: number): Promise<readonly FraudEventWindow[]> {
    if (!Number.isFinite(nowMs)) throw new FraudEventWindowsUnavailable('지금 시각이 유한한 밀리초가 아니다');
    const lookback = this.d.lookbackMs ?? FRAUD_EVENT_LOOKBACK_MS;
    if (!Number.isFinite(lookback) || lookback < 0) throw new FraudEventWindowsUnavailable('onsale-opens 뒤 보기가 올바르지 않다');
    const chunks: [number, number][] = [];
    for (let from = nowMs - lookback; from < nowMs; from += FRAUD_EVENT_CHUNK_MS) {
      chunks.push([from, Math.min(from + FRAUD_EVENT_CHUNK_MS, nowMs)]);
    }
    const pages = await Promise.all(chunks.map(([from, to]) => this.#fetch(from, to)));
    // 경계가 겹칠 수 있으므로 회차 ID로 한 번만 센다.
    const unique = new Map<string, { eventId: string; opensAtMs: number }>();
    for (const page of pages) for (const item of page) if (!unique.has(item.eventId)) unique.set(item.eventId, item);
    const parsed = [...unique.values()];
    const windows: FraudEventWindow[] = [];
    for (const item of parsed) {
      const schedule = await this.d.schedule.get(item.eventId);
      if (!schedule) continue;
      windows.push({
        eventId: item.eventId,
        opensAtMs: schedule.opensAtMs,
        saleEndsAtMs: schedule.saleEndsAtMs,
        limitPerPerson: schedule.perPersonLimit ?? this.d.limitPerPerson,
      });
    }
    return windows.sort((a, b) => (a.eventId < b.eventId ? -1 : a.eventId > b.eventId ? 1 : 0));
  }
}
