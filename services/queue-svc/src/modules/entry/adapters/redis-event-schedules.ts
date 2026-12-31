// 회차 일정·정렬 설정 사본(q:{event:E}:cfg, docs/data.md §3)을 읽는다. 진입 경로가 공연 DB에 기대지 않게 대기열 Redis에 두고,
// 파드 메모리에 1초 [가정] 둔다. 쓰는 쪽은 판매 승인(BUILD_ORDER LCH-080)이다.
import { Inject, Injectable } from '@nestjs/common';
import { CLOCK, type Clock, type HotRedis, redisScript } from '@peaket/platform';
import type { EventSchedules } from '../domain/ports.js';
import { type EventSchedule, parseEligibility } from '../domain/queue.js';
import { QUEUE_REDIS, guard, keys } from './redis-entry-store.js';
import { SCHEDULE_LUA } from './entry-lua.js';

export const SCHEDULE_CACHE_MS = 1_000;
/** 진행 중인 회차 목록(admission-ctrl 리더가 읽는다, docs/data.md §3) */
export const EVENTS_KEY = 'q:{admission}:events';
const SCHEDULE = redisScript(SCHEDULE_LUA);
/** 캐시에 두는 회차 수의 상한 [가정]. 넘으면 가장 오래 둔 것부터 지운다(동시에 판매하는 회차는 이보다 훨씬 적다) */
export const SCHEDULE_CACHE_MAX = 1_000;

function fieldsOf(raw: unknown): Record<string, string> {
  if (Array.isArray(raw)) {
    const o: Record<string, string> = {};
    for (let i = 0; i + 1 < raw.length; i += 2) o[String(raw[i])] = String(raw[i + 1]);
    return o;
  }
  if (raw && typeof raw === 'object') return Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, String(v)]));
  return {};
}

/** 좌석맵 판 번호의 위 끝(purchase-svc 좌석맵 판과 같은 u32) */
const U32_MAX = 4_294_967_295;
const int = (v: string | undefined): number | null => (v !== undefined && /^\d{1,16}$/.test(v) ? Number(v) : null);
const flag = (v: string | undefined): boolean | null => (v === '1' ? true : v === '0' ? false : null);

/** 묶음 구간 길이는 선택 칸이다(없으면 2초 [가정], 있으면 1~60초만 받는다). 없으면 undefined, 틀리면 null */
function batchWindowMsOf(v: string | undefined): number | null | undefined {
  if (v === undefined) return undefined;
  const ms = int(v);
  return ms !== null && ms >= 1 && ms <= 60_000 ? ms : null;
}

/**
 * 좌석맵 판 번호는 선택 칸이다. 게시한 판은 1부터다(openapi SeatMapLayout.layoutVersion, 0은 게시하지 않는 초안).
 * 모양이 틀리면 그 칸만 버린다(좌석맵 미리 받기만 쉬고 대기열은 연다, ADR-0219 결정 7)
 */
function layoutVersionOf(v: string | undefined): number | undefined {
  if (v === undefined || !/^[1-9][0-9]{0,9}$/.test(v)) return undefined;
  const version = Number(v);
  return version <= U32_MAX ? version : undefined;
}

/** 추가 오픈 앞의 멈춤 구간은 선택 칸이다. 없거나 0이거나 모양이 틀리면 그 칸만 버린다(대기열은 연다) */
function extraOpenOf(f: Record<string, string>): Pick<EventSchedule, 'extraOpen'> {
  const [holdFromMs, opensAtMs] = [int(f.extraOpenHoldFromMs), int(f.extraOpenAtMs)];
  return holdFromMs !== null && opensAtMs !== null && holdFromMs < opensAtMs ? { extraOpen: { holdFromMs, opensAtMs } } : {};
}

export interface ScheduleOptions {
  /** 순수 선착순 시험 값(local·ci만, ADR-0459 결정 6): 로비 셔플도 묶음도 끈 회차를 읽는다 */
  plainFifo?: boolean;
}

/** 사본 값을 읽는다. 칸이 빠졌거나 형이 틀리면 null(열리지 않은 회차로 본다) */
export function parseSchedule(raw: unknown, o: ScheduleOptions = {}): EventSchedule | null {
  const f = fieldsOf(raw);
  const opensAtMs = int(f.opensAtMs);
  const startsAtMs = int(f.startsAtMs);
  const lobbyShuffle = flag(f.lobbyShuffle);
  const openBatch = flag(f.openBatch);
  if (opensAtMs === null || startsAtMs === null || lobbyShuffle === null || openBatch === null) return null;
  // 둘 다 끈 조합은 받지 않는다(ADR-0118, 공연 등록 422·DB CHECK)
  if (!lobbyShuffle && !openBatch && !o.plainFifo) return null;
  const windowMs = batchWindowMsOf(f.batchWindowMs);
  if (windowMs === null) return null;
  const layoutVersion = layoutVersionOf(f.layoutVersion);
  // 로비 분은 선택 칸이다(없으면 10분 [가정]). 0~60만 받고 틀리면 그 칸을 버린다(ADR-0231 결정 4, core-svc의 lobby_minutes 범위)
  const lobbyMinutes = int(f.lobbyMinutes);
  // 판매 자격 창·후보 명단은 선택 칸이다. 모양이 틀리면 그 칸만 버리지 않고 INVALID로 두어 로비·진입을 막는다(열린 쪽으로 열지 않는다, ADR-0265 결정 5·6)
  const eligibility = parseEligibility(f.eligGates, f.eligLists);
  return { opensAtMs, startsAtMs, lobbyShuffle, openBatch, eligibility, ...(windowMs !== undefined ? { batchWindowMs: windowMs } : {}), ...(layoutVersion !== undefined ? { layoutVersion } : {}), ...(lobbyMinutes !== null && lobbyMinutes <= 60 ? { lobbyMinutes } : {}), ...extraOpenOf(f) };
}

@Injectable()
export class RedisEventSchedules implements EventSchedules {
  // 있는 회차만 둔다. 없는 회차까지 두면 형식만 맞는 무작위 회차 ID로 파드 메모리를 키울 수 있다(2026-11-03 새 맥락 리뷰)
  readonly #cache = new Map<string, { at: number; value: EventSchedule }>();

  constructor(
    @Inject(QUEUE_REDIS) private readonly redis: HotRedis,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly options: ScheduleOptions = {},
  ) {}

  async get(eventId: string): Promise<EventSchedule | null> {
    const now = this.clock.monotonicMs();
    const hit = this.#cache.get(eventId);
    if (hit && now - hit.at < SCHEDULE_CACHE_MS) return hit.value;
    // 읽으면서 세대 키를 맞춘다(없으면 쓰고, 오픈 전에 주 노드가 바뀌었으면 바꾼다, ADR-0181)
    const value = parseSchedule(await guard(this.redis.evalScript(SCHEDULE, [keys.cfg(eventId), keys.epoch(eventId), keys.seq(eventId)], [])), this.options);
    this.#cache.delete(eventId);
    if (value === null) return null;
    // 리더(admission-ctrl)가 볼 진행 중인 회차 목록에 넣는다. 점수는 회차 키 수명(판매 종료 + 1일 = 공연 시작)이다(ADR-0182 결정 2).
    // 최선 노력: 목록 슬롯의 노드가 아파도 진입을 막지 않게 기다리지 않는다(다음 캐시 만료 때 다시 넣는다)
    void this.redis.command(['ZADD', EVENTS_KEY, 'GT', String(value.startsAtMs), eventId], { key: EVENTS_KEY }).catch(() => undefined);
    this.#cache.set(eventId, { at: now, value });
    while (this.#cache.size > SCHEDULE_CACHE_MAX) this.#cache.delete(this.#cache.keys().next().value!);
    return value;
  }

  cachedForTest(): number {
    return this.#cache.size;
  }

  /** 시험이 일정 사본을 바꾼 뒤 1초 캐시를 비운다(Lua는 서버 시각을 쓰므로 실제 Valkey 시험에서 필요하다) */
  clearForTest(): void {
    this.#cache.clear();
  }
}
