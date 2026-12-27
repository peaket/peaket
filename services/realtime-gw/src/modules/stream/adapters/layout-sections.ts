// 지금 파는 좌석맵 판의 구역 수 읽기(docs/features/seat-hold.md §7 'realtime-gw의 첫 구현' '구역 수', ADR-0296 결정 3, ADR-0610 결정 8, BUILD_ORDER HOT-090).
// purchase-svc 내부 경로에 묻는다. local·ci·demo에서 폴더가 있으면 파일을 먼저 본다: PEAKET_SEATMAP_DIR의 {eventId}.json에서 layout.layoutVersion(u32)과 layout.sections의 개수(1~65,535)만 읽고 좌석 층은 보지 않는다.
// 읽는 때와 기억은 seat-hold §2 '운영 좌석맵 판'의 '읽는 때'와 같다: 처음 붙을 때 한 번(같은 회차의 동시 요청은 한 번만 읽는다),
// 없거나 틀리면 1초 동안 '없음'을 기억하고(1,024개까지, 넘으면 가장 오래된 것부터 잊는다), 30초 [가정]마다 읽은 회차를 다시 읽고
// 실패하면 이전 판을 둔다. 판을 바꾸는 것은 판 번호(layoutVersion)가 오른 파일뿐이다(낮은 판으로 되돌리거나 같은 판 번호의 다른 구역 수는 받지 않는다).
// 회차는 Map으로만 찾는다(ASVS v5.0.0-15.3.6). 유스케이스 층의 형을 가져오지 않는다(층 의존 방향: 어댑터는 유스케이스를 가져오지 않는다).
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Clock, ExternalHttpClient } from '@peaket/platform';

/** 좌석 Redis 키 조각 모양(purchase-svc KEY_PART와 같다). 이 모양이 아니면 파일에 닿지 않는다(경로를 벗어나는 값을 막는다) */
const KEY_PART = /^[A-Za-z0-9_-]{1,64}$/;
/** 다시 읽는 간격(ms, [가정]) */
export const LAYOUT_REFRESH_MS = 30_000;
/** 없음·틀림을 기억하는 시간(ms) */
export const LAYOUT_MISSING_TTL_MS = 1_000;
/** 없음 기억의 개수 상한 */
export const LAYOUT_MISSING_MAX = 1_024;
const U32_MAX = 0xffff_ffff;
const MAX_SECTIONS = 65_535;

export interface LayoutSections {
  layoutVersion: number;
  sectionCount: number;
}

const isVersion = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= U32_MAX;

/** 판 파일 값에서 판 번호와 구역 수. 틀리면 undefined */
export function layoutSectionsOf(raw: unknown): LayoutSections | undefined {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const layout = (raw as { layout?: unknown }).layout;
  if (layout === null || typeof layout !== 'object' || Array.isArray(layout)) return undefined;
  const { layoutVersion, sections } = layout as { layoutVersion?: unknown; sections?: unknown };
  if (!isVersion(layoutVersion)) return undefined;
  if (!Array.isArray(sections) || sections.length < 1 || sections.length > MAX_SECTIONS) return undefined;
  return { layoutVersion, sectionCount: sections.length };
}

export interface LayoutSectionsOptions {
  /** 판 파일 폴더. 없으면 파일을 보지 않는다 */
  dir?: string;
  /** 파일이 없을 때 묻는 곳(purchaseSections). 판이 없으면 undefined, 묻지 못하면 던진다 */
  remote?: (eventId: string) => Promise<LayoutSections | undefined>;
  clock: Clock;
  /** 읽지 못했을 때 warn 한 줄(회차 ID와 이유 코드만) */
  logger?: { warn(obj: object, msg: string): void };
  /** 파일 읽기(시험에서 바꿔 끼운다). 없으면 undefined, 읽지 못하면 던진다 */
  read?: (path: string) => Promise<string | undefined>;
}

const isFileMissing = (err: unknown): boolean => (err as { code?: unknown } | null)?.code === 'ENOENT';

async function readText(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8');
  } catch (err) {
    if (isFileMissing(err)) return undefined;
    throw err;
  }
}

/** purchase-svc에 묻는 호출의 상한 [가정] */
const REMOTE_TIMEOUT_MS = 1_000;

/** purchase-svc `GET /internal/v1/events/{eventId}/seat-sections`. 404는 판이 없는 것이고, 그 밖의 실패와 모양이 틀린 답은 던진다 */
export function purchaseSections(client: Pick<ExternalHttpClient, 'request'>, internalToken?: string): (eventId: string) => Promise<LayoutSections | undefined> {
  return async (eventId) => {
    const res = await client.request({
      method: 'GET',
      path: '/internal/v1/events/{eventId}/seat-sections',
      params: { eventId },
      ...(internalToken ? { headers: { 'x-peaket-internal-token': internalToken } } : {}),
      timeoutCapMs: REMOTE_TIMEOUT_MS,
    });
    if (res.status === 404) return undefined;
    if (!res.ok) throw new Error(`purchase-svc 구역 수 읽기 ${res.status}`);
    const { layoutVersion, sectionCount } = (await res.json()) as { layoutVersion?: unknown; sectionCount?: unknown };
    if (!isVersion(layoutVersion) || typeof sectionCount !== 'number' || !Number.isInteger(sectionCount) || sectionCount < 1 || sectionCount > MAX_SECTIONS) throw new Error('purchase-svc 구역 수 답의 모양이 틀렸다');
    return { layoutVersion, sectionCount };
  };
}

/** 회차별 판 파일의 구역 수를 기억하는 곳. get은 핸드셰이크가, count는 허브(구역 색인 검사)가 부른다 */
export class LayoutSectionsFile {
  readonly #entries = new Map<string, LayoutSections>();
  /** 없음/틀림을 기억하는 회차 → 기억이 끝나는 단조 시각(벽시계가 뒤로 가도 기억이 늘지 않게) */
  readonly #missing = new Map<string, number>();
  readonly #loading = new Map<string, Promise<LayoutSections | undefined>>();
  readonly #read: (path: string) => Promise<string | undefined>;

  constructor(private readonly o: LayoutSectionsOptions) {
    this.#read = o.read ?? readText;
  }

  /** 그 회차의 판(처음이면 파일을 읽는다). 없거나 틀리면 undefined */
  async get(eventId: string): Promise<LayoutSections | undefined> {
    if (typeof eventId !== 'string' || !KEY_PART.test(eventId)) return undefined;
    const known = this.#entries.get(eventId);
    if (known) return known;
    const until = this.#missing.get(eventId);
    if (until !== undefined) {
      if (this.o.clock.monotonicMs() < until) return undefined;
      this.#missing.delete(eventId);
    }
    let p = this.#loading.get(eventId);
    if (!p) {
      p = this.#load(eventId).finally(() => this.#loading.delete(eventId));
      this.#loading.set(eventId, p);
    }
    return p;
  }

  /** 지금 기억한 판의 구역 수(파일을 읽지 않는다). 모르면 undefined */
  count(eventId: string): number | undefined {
    return this.#entries.get(eventId)?.sectionCount;
  }

  /** 읽은 회차를 모두 다시 읽는다. 던지지 않는다(실패하면 이전 판을 그대로 둔다) */
  async refresh(): Promise<void> {
    for (const [eventId, old] of [...this.#entries]) {
      try {
        const next = await this.#fetch(eventId);
        if (typeof next === 'string') {
          this.o.logger?.warn({ eventId, code: next === 'missing' ? 'FILE_GONE' : 'BAD_LAYOUT' }, '좌석맵 판이 사라졌거나 틀려 이전 판을 그대로 둔다');
          continue;
        }
        if (next.layoutVersion > old.layoutVersion) this.#entries.set(eventId, next);
      } catch {
        this.o.logger?.warn({ eventId, code: 'LOAD_FAILED' }, '좌석맵 판을 다시 받지 못해 이전 판을 그대로 둔다');
      }
    }
  }

  /** 파일이 있으면 파일, 없으면 purchase-svc. 읽지 못하면 던진다 */
  async #fetch(eventId: string): Promise<LayoutSections | 'missing' | 'bad'> {
    const text = this.o.dir === undefined ? undefined : await this.#read(join(this.o.dir, `${eventId}.json`));
    if (text !== undefined) return layoutSectionsOf(JSON.parse(text) as unknown) ?? 'bad';
    return (await this.o.remote?.(eventId)) ?? 'missing';
  }

  /**
   * 판을 읽어 기억한다. 없거나 틀리거나 읽지 못하면 1초 동안 '없음'으로 기억해, 같은 회차의 반복 요청이 다시 읽지 않게 한다.
   * '없음' 기억은 Map의 삽입 순서를 쓴다: 지운 뒤 다시 넣어 이 회차를 가장 최근으로 옮기고, 넘치면 가장 오래된 것부터 잊는다.
   */
  async #load(eventId: string): Promise<LayoutSections | undefined> {
    const remember = (): undefined => {
      this.#missing.delete(eventId);
      this.#missing.set(eventId, this.o.clock.monotonicMs() + LAYOUT_MISSING_TTL_MS);
      while (this.#missing.size > LAYOUT_MISSING_MAX) {
        const oldest = this.#missing.keys().next().value;
        if (oldest === undefined) break;
        this.#missing.delete(oldest);
      }
      return undefined;
    };
    try {
      const entry = await this.#fetch(eventId);
      if (entry === 'missing') return remember();
      if (entry === 'bad') {
        this.o.logger?.warn({ eventId, code: 'BAD_LAYOUT' }, '좌석맵 판 파일이 틀렸다');
        return remember();
      }
      this.#entries.set(eventId, entry);
      return entry;
    } catch {
      this.o.logger?.warn({ eventId, code: 'LOAD_FAILED' }, '좌석맵 판을 받지 못했다');
      return remember();
    }
  }
}
