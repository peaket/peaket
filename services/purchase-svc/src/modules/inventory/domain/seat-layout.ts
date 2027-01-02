// 회차 좌석맵 판 파일 해석(docs/features/seat-hold.md §2 '운영 좌석맵 판', BUILD_ORDER PRF-137). 순수 함수라 프레임워크·플랫폼 형을 가져오지 않는다.
import { type OrderPoint, seatScorer } from '@peaket/validation/auto-order';
import { MAX_SEATS, SEAT_ID_PATTERN, type SeatRef } from './hold.js';
import type { EventSeatConfig } from './ports.js';
import { U16_MAX, U32_MAX } from './snapshot.js';

/** 회차 좌석 수(가장 큰 seatIndexRange.to + 1)의 상한 1,000,000 [가정]. 비트맵·스냅샷 버퍼가 요청마다 이 크기에 비례하므로 오타 하나가 파드 메모리를 채우지 않게 한다 */
export const MAX_SEAT_COUNT = 1_000_000;

/** 판 파일을 받지 못하는 까닭(로그에는 이 코드만 싣는다: 좌석 ID·파일 내용은 싣지 않는다) */
export type SeatMapFileErrorCode =
  | 'NOT_OBJECT'
  | 'BAD_LIMIT'
  | 'BAD_SALE_END'
  /** 선택 칸 saleOpensAt이 ISO 8601이 아니다(ADR-0610) */
  | 'BAD_SALE_OPEN'
  | 'BAD_LAYOUT_VERSION'
  | 'NO_SECTIONS'
  | 'BAD_SECTION_RANGE'
  | 'SECTION_RANGE_OVERLAP'
  | 'BAD_SEAT'
  | 'SEAT_OUT_OF_RANGE'
  | 'SEAT_ID_DUPLICATE'
  | 'SEAT_INDEX_DUPLICATE'
  | 'NO_TIER'
  | 'BAD_SECTION_ID'
  /** tierPrices가 객체가 아니거나 값이 0 이상 안전한 정수가 아니거나 등급 ID가 비었다(BUILD_ORDER PRF-161) */
  | 'BAD_TIER_PRICES'
  /** 결제 시도의 선택 칸(orderName·entryOpensAt·virtualAccountAllowed)이 규칙에 맞지 않는다(BUILD_ORDER PRF-191) */
  | 'BAD_CHECKOUT_FIELDS';

export class SeatMapFileError extends Error {
  constructor(readonly code: SeatMapFileErrorCode) {
    super(`좌석맵 판 파일을 받지 못했다: ${code}`);
    this.name = 'SeatMapFileError';
  }
}

/** 구역 하나의 비트맵 범위(둘 다 포함) */
export interface SectionRange {
  sectionIndex: number;
  sectionId: string;
  from: number;
  to: number;
}

/** 해석한 판 */
export interface ParsedSeatMap {
  config: EventSeatConfig;
  /** 오픈 시각(core-svc 문서의 saleOpensAt, ADR-0610). 판 파일에는 없다 */
  saleOpensAtMs?: number;
  /** 판의 모든 구역 수(좌석이 없는 구역 포함) */
  sectionCount: number;
  /** 구역(seatIndexRange가 있는 구역만, 구역 색인 오름차순) */
  sections: readonly SectionRange[];
  /** 좌석 ID → 고를 수 있는 좌석(판매 제외석은 없다) */
  byId: ReadonlyMap<string, SeatRef>;
  /** 좌석 ID → 판매 제외석 */
  excludedById: ReadonlyMap<string, SeatRef>;
  /** 색인 → 판의 좌석(판매 제외석 포함, 판매 제외 표시 없이) */
  byIndex: ReadonlyMap<number, SeatRef>;
}

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNonNegInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const isId = (v: unknown): v is string => typeof v === 'string' && SEAT_ID_PATTERN.test(v);
/** ISO 8601 날짜와 시각(시간대 포함) */
const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
/** ISO 8601 글 → epoch ms. 모양이 틀리면 NaN */
const isoMsOf = (v: unknown): number => (typeof v === 'string' && ISO_DATE_TIME.test(v) ? Date.parse(v) : Number.NaN);

/**
 * 판 파일의 선택 칸 tierPrices({등급 ID: 원}, docs/features/payment.md §2 '주문 생성의 첫 구현' 금액, BUILD_ORDER PRF-161)를 해석한다.
 * 칸이 없으면(undefined) undefined(기존 판 파일도 그대로 읽힌다). 있으면 배열이 아닌 객체이고 값마다 0 이상 PostgreSQL int4 이하 정수, 등급 ID는 1~64자여야 한다.
 * 판에 없는 등급의 가격이 있어도 받는다(쓰지 않을 뿐이다). 결과는 얼린 새 객체(자기 속성만, 프로토타입 없음)다.
 * parseEventSeatMapFile이 이 함수로 config.tierPrices를 채운다(칸이 없으면 config에 tierPrices 칸도 없다)
 * @throws SeatMapFileError('BAD_TIER_PRICES') 위 규칙을 어김
 */
export function parseTierPrices(raw: unknown): Readonly<Record<string, number>> | undefined {
  if (raw === undefined) return undefined;
  if (!isObject(raw)) throw new SeatMapFileError('BAD_TIER_PRICES');
  // 프로토타입 없는 새 객체에 자기 속성만 옮긴다(JSON의 "__proto__" 칸도 자기 속성으로 검사되고, 결과의 프로토타입을 바꾸지 못한다)
  const out = Object.create(null) as Record<string, number>;
  for (const tierId of Object.keys(raw)) {
    const price = raw[tierId];
    if (tierId.length < 1 || tierId.length > TIER_ID_MAX) throw new SeatMapFileError('BAD_TIER_PRICES');
    if (typeof price !== 'number' || !Number.isInteger(price) || price < 0 || price > INT4_MAX) throw new SeatMapFileError('BAD_TIER_PRICES');
    out[tierId] = price;
  }
  return Object.freeze(out);
}

/** 주문명 길이 상한 100자 [가정](payment-svc ORDER_NAME_MAX_LENGTH와 같은 값) */
const ORDER_NAME_MAX = 100;
/** 주문명에서 받지 않는 글자: 제어(Cc), 양방향 제어·폭 없는 문자를 포함한 서식(Cf), 줄·문단 구분자(Zl·Zp), 글자처럼 보이는 빈칸인 한글 채움 문자(payment-svc와 같은 규칙) */
const ORDER_NAME_FORBIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\u115F\u1160\u3164\uFFA0]/u;
/** 입장 시각 상한(9999년의 끝, payment-svc ENTRY_OPENS_AT_MAX_MS와 같은 값) */
const ENTRY_OPENS_AT_MAX_MS = 253_402_300_799_999;

/**
 * 판 파일의 결제 시도 선택 칸 셋(docs/features/seat-hold.md §2 '운영 좌석맵 판', BUILD_ORDER PRF-191). 없는 칸은 결과에 없다.
 * @throws SeatMapFileError('BAD_CHECKOUT_FIELDS') 주문명이 1~100자의 글이 아니거나 금지 문자가 있거나 공백뿐, 입장 시각이 ISO 8601이 아니거나 범위 밖, 가상계좌가 불리언이 아님
 */
function parseCheckoutFields(raw: Record<string, unknown>): { orderName?: string; entryOpensAtMs?: number; virtualAccountAllowed?: boolean } {
  const { orderName, entryOpensAt, virtualAccountAllowed } = raw;
  if (orderName !== undefined) {
    const valid = typeof orderName === 'string' && [...orderName].length >= 1 && [...orderName].length <= ORDER_NAME_MAX && orderName.trim() !== '' && !ORDER_NAME_FORBIDDEN.test(orderName);
    if (!valid) throw new SeatMapFileError('BAD_CHECKOUT_FIELDS');
  }
  let entryOpensAtMs: number | undefined;
  if (entryOpensAt !== undefined) {
    entryOpensAtMs = isoMsOf(entryOpensAt);
    if (!(Number.isFinite(entryOpensAtMs) && entryOpensAtMs > 0 && entryOpensAtMs <= ENTRY_OPENS_AT_MAX_MS)) throw new SeatMapFileError('BAD_CHECKOUT_FIELDS');
  }
  if (virtualAccountAllowed !== undefined && typeof virtualAccountAllowed !== 'boolean') throw new SeatMapFileError('BAD_CHECKOUT_FIELDS');
  return {
    ...(typeof orderName === 'string' ? { orderName } : {}),
    ...(entryOpensAtMs !== undefined ? { entryOpensAtMs } : {}),
    ...(typeof virtualAccountAllowed === 'boolean' ? { virtualAccountAllowed } : {}),
  };
}

/** 가격 상한(PostgreSQL int4, 주문 금액·항목 가격 칸) */
const INT4_MAX = 2_147_483_647;
/** 등급 ID 글 길이 상한(주문 항목 tier 칸과 같은 64자) */
const TIER_ID_MAX = 64;

/** 게이트 구역 이름. 글이 아니거나 빈칸뿐이면 없는 것으로 본다(구역이 없어도 판은 읽는다) */
const gateZoneOf = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined);

/** 이웃한 좌석 사이가 그 구역 보통 간격의 이 배를 넘으면 통로로 본다 [가정] */
const AISLE_RATIO = 1.5;

/** 연석 판정에 쓰는 판 파일의 좌석 칸(모두 선택. 없거나 모양이 틀리면 그 비교를 하지 않는다) */
interface SeatPlace {
  seatOffset: number;
  row?: unknown;
  x?: unknown;
  y?: unknown;
}

/**
 * 구역 하나에서 바로 앞 자리와 나란히 붙어 있지 않은 자리의 seatOffset(자동 배정이 줄 끝과 다음 줄 처음, 통로 양쪽을 연석으로 주지 않게 한다).
 * - 줄 이름(row)이 다르면 떨어진 자리다.
 * - 같은 줄이면 두 좌석의 거리가 그 구역 보통 간격의 AISLE_RATIO배를 넘을 때 떨어진 자리다. 통로나 빼낸 좌석(기둥)이 사이에 있다.
 * - 보통 간격은 같은 줄 이웃 거리의 아래쪽 4분의 1 값이다. 통로가 많은 구역에서도 통로 폭이 기준이 되지 않는다.
 */
export function seatGapsOf(seats: readonly SeatPlace[]): Set<number> {
  const gaps = new Set<number>();
  const sorted = [...seats].sort((a, b) => a.seatOffset - b.seatOffset);
  const near: { offset: number; distance: number }[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const a = sorted[i - 1]!;
    const b = sorted[i]!;
    if (b.seatOffset !== a.seatOffset + 1) continue;
    if (typeof a.row === 'string' && typeof b.row === 'string' && a.row !== b.row) {
      gaps.add(b.seatOffset);
      continue;
    }
    const distance = Math.hypot(Number(b.x) - Number(a.x), Number(b.y) - Number(a.y));
    if (Number.isFinite(distance) && distance > 0) near.push({ offset: b.seatOffset, distance });
  }
  const distances = near.map((n) => n.distance).sort((a, b) => a - b);
  const usual = distances[Math.floor((distances.length - 1) / 4)];
  if (usual !== undefined) for (const n of near) if (n.distance > usual * AISLE_RATIO) gaps.add(n.offset);
  return gaps;
}

const pointOf = (v: unknown): OrderPoint | undefined => {
  if (!isObject(v)) return undefined;
  const { x, y } = v;
  return typeof x === 'number' && typeof y === 'number' && Number.isFinite(x) && Number.isFinite(y) ? { x, y } : undefined;
};

/**
 * 판에 기준점(autoAssignFocus)이 있으면 좌석마다 자동 배정 점수를 단다(ADR-0608 결정 4). 에디터의 미리보기와 같은 좌석 전체로 셈한다.
 * 기준점이 없거나 좌표가 빠진 좌석이 하나라도 있으면 달지 않는다: 한 후보 목록에 두 차례가 섞이지 않게 한다
 */
function scoreSeats(focusValue: unknown, seats: readonly { ref: SeatRef; point: OrderPoint | undefined }[]): void {
  const focus = pointOf(focusValue);
  const points = seats.flatMap((s) => s.point ?? []);
  if (!focus || points.length < seats.length) return;
  const score = seatScorer(points, focus);
  seats.forEach(({ ref }, i) => {
    ref.autoScore = score(points[i]!);
  });
}

/** 선택 칸 등급 이름(홀드 응답의 tierName, BUILD_ORDER HOT-070). 모양이 틀린 값은 뺀다(표시 값이라 판을 막지 않는다) */
function tierNamesOf(raw: unknown): Record<string, string> | undefined {
  if (!isObject(raw)) return undefined;
  const isTierName = (v: unknown): boolean => typeof v === 'string' && v.length > 0 && v.length <= 32;
  return Object.fromEntries(Object.entries(raw).filter(([tierId, name]) => tierId.length > 0 && isTierName(name))) as Record<string, string>;
}

/** 읽은 구역 하나: 비트맵 범위와, 좌석이 물려받는 게이트 구역·등급, 아직 검사하지 않은 좌석 목록 */
interface ParsedSection {
  readonly range: SectionRange;
  readonly gateZone: string | undefined;
  readonly tierId: unknown;
  readonly seats: readonly unknown[];
}

/** 구역의 머리 칸을 해석한다. seatIndexRange가 없는 구역은 undefined(건너뛴다) */
function parseSection(sec: unknown, sectionIndex: number): ParsedSection | undefined {
  if (!isObject(sec)) throw new SeatMapFileError('NOT_OBJECT');
  if (!isId(sec.sectionId)) throw new SeatMapFileError('BAD_SECTION_ID');
  const range = sec.seatIndexRange;
  if (range === undefined) return undefined;
  if (!isObject(range) || !isNonNegInt(range.from) || !isNonNegInt(range.to) || range.from > range.to) throw new SeatMapFileError('BAD_SECTION_RANGE');
  const { from, to } = range;
  if (to + 1 > MAX_SEAT_COUNT) throw new SeatMapFileError('BAD_SECTION_RANGE');
  const seats = sec.seats ?? [];
  if (!Array.isArray(seats)) throw new SeatMapFileError('BAD_SEAT');
  return { range: { sectionIndex, sectionId: sec.sectionId, from, to }, gateZone: gateZoneOf(sec.gateZone), tierId: sec.tierId, seats };
}

/** 좌석의 필수 칸과 불리언 선택 칸이 모양에 맞는가 */
function isSeatShape(v: unknown): v is Record<string, unknown> & { seatId: string; index: number } {
  const isOptionalBoolean = (x: unknown): boolean => x === undefined || typeof x === 'boolean';
  return isObject(v) && isId(v.seatId) && isNonNegInt(v.index) && isOptionalBoolean(v.unavailable) && isOptionalBoolean(v.wheelchair) && isOptionalBoolean(v.restrictedView);
}

/** 좌석 하나 → SeatRef. 등급·게이트 구역이 없으면 구역의 것을 쓴다 */
function seatRefOf(seat: Record<string, unknown> & { seatId: string; index: number }, section: ParsedSection): SeatRef {
  const { sectionIndex, sectionId, from, to } = section.range;
  if (seat.index < from || seat.index > to) throw new SeatMapFileError('SEAT_OUT_OF_RANGE');
  const tier = seat.tierId ?? section.tierId;
  if (typeof tier !== 'string' || tier.length === 0) throw new SeatMapFileError('NO_TIER');
  const label = typeof seat.label === 'string' && seat.label.length > 0 && seat.label.length <= 64 ? seat.label : undefined;
  const gateZone = gateZoneOf(seat.gateZone) ?? section.gateZone;
  return {
    seatId: seat.seatId,
    index: seat.index,
    sectionId,
    sectionIndex,
    seatOffset: seat.index - from,
    tierId: tier,
    ...(label !== undefined ? { label } : {}),
    ...(gateZone !== undefined ? { gateZone } : {}),
    ...(seat.wheelchair === true ? { wheelchair: true } : {}),
    ...(seat.restrictedView === true ? { restrictedView: true } : {}),
  };
}

/** 판 전체에서 모으는 좌석 표 */
interface SeatTables {
  readonly byId: Map<string, SeatRef>;
  readonly excludedById: Map<string, SeatRef>;
  readonly byIndex: Map<number, SeatRef>;
  /** 좌석 ID 겹침은 판매 제외석까지 센다(판매 제외석은 byId에 넣지 않는다) */
  readonly seenIds: Set<string>;
  readonly placed: { ref: SeatRef; point: OrderPoint | undefined }[];
}

/** 구역의 좌석을 해석해 판의 표에 더한다. 색인·좌석 ID는 판 전체에서 겹치지 않아야 한다. 좌석 SEATS_PER_TURN개마다 yield한다 */
function* addSeats(tables: SeatTables, section: ParsedSection): Generator<void, void> {
  const refs: SeatRef[] = [];
  const places: SeatPlace[] = [];
  for (const seat of section.seats) {
    if (!isSeatShape(seat)) throw new SeatMapFileError('BAD_SEAT');
    const ref = seatRefOf(seat, section);
    if (tables.byIndex.has(ref.index)) throw new SeatMapFileError('SEAT_INDEX_DUPLICATE');
    if (tables.seenIds.has(ref.seatId)) throw new SeatMapFileError('SEAT_ID_DUPLICATE');
    tables.seenIds.add(ref.seatId);
    tables.byIndex.set(ref.index, ref);
    (seat.unavailable === true ? tables.excludedById : tables.byId).set(ref.seatId, ref);
    refs.push(ref);
    tables.placed.push({ ref, point: pointOf(seat) });
    places.push({ seatOffset: ref.seatOffset, row: seat.row, x: seat.x, y: seat.y });
    if (tables.placed.length % SEATS_PER_TURN === 0) yield;
  }
  const gaps = seatGapsOf(places);
  for (const ref of refs) if (gaps.has(ref.seatOffset)) ref.gapBefore = true;
}

/**
 * 판 파일(JSON을 읽은 값)을 해석한다. 규칙은 docs/features/seat-hold.md §2 '운영 좌석맵 판'이다:
 * { perAccountLimit(1~4 정수), saleEndsAt(ISO 8601 날짜), 선택 칸 tierPrices·orderName·entryOpensAt·virtualAccountAllowed, layout(SeatMapLayout: layoutVersion u32 정수, sections[] 각 {sectionId, tierId?, seatIndexRange{from,to}, seats[] {seatId, index, tierId?, unavailable?}}) }.
 * 구역 색인 = sections 배열 차례, seatOffset = index − from, 등급 = 좌석 tierId ?? 구역 tierId, 판매 제외 = unavailable === true, seatCount = 가장 큰 to + 1.
 * seatIndexRange가 없는 구역은 건너뛴다(구역 색인은 배열 차례 그대로). 하나라도 어기면 SeatMapFileError.
 * @throws SeatMapFileError 위 규칙을 어김
 */
export function parseEventSeatMapFile(eventId: string, raw: unknown): ParsedSeatMap {
  const steps = parseSteps(eventId, raw);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

/**
 * parseEventSeatMapFile과 같은 해석을 좌석 SEATS_PER_TURN개마다 이벤트 루프에 차례를 넘기며 한다(ADR-0626).
 * 워커 스레드에 맡기지 않는다: 결과(좌석 객체 5만 개)를 넘겨받는 복사가 해석보다 오래 막는다
 * @throws SeatMapFileError parseEventSeatMapFile과 같다
 */
export async function parseEventSeatMapFileInTurns(eventId: string, raw: unknown): Promise<ParsedSeatMap> {
  const steps = parseSteps(eventId, raw);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
    await new Promise((resolve) => setImmediate(resolve));
  }
}

/** 한 차례에 해석하는 좌석 수 [가정] */
const SEATS_PER_TURN = 5_000;

/** 쉬어도 되는 자리마다 yield한다 */
function* parseSteps(eventId: string, raw: unknown): Generator<void, ParsedSeatMap> {
  if (!isObject(raw)) throw new SeatMapFileError('NOT_OBJECT');
  const limit = raw.perAccountLimit;
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > MAX_SEATS) throw new SeatMapFileError('BAD_LIMIT');
  const saleEndsAtMs = isoMsOf(raw.saleEndsAt);
  if (!Number.isFinite(saleEndsAtMs)) throw new SeatMapFileError('BAD_SALE_END');
  const saleOpensAtMs = raw.saleOpensAt === undefined ? undefined : isoMsOf(raw.saleOpensAt);
  if (saleOpensAtMs !== undefined && !Number.isFinite(saleOpensAtMs)) throw new SeatMapFileError('BAD_SALE_OPEN');
  // 선택 칸 등급 가격(주문 생성의 금액, BUILD_ORDER PRF-161). 틀리면 그 파일 전체를 받지 않는다
  const tierPrices = parseTierPrices(raw.tierPrices);
  const tierNames = tierNamesOf(raw.tierNames);
  // 선택 칸 결제 시도의 주문명·입장 시각·가상계좌(BUILD_ORDER PRF-191). 틀리면 그 파일 전체를 받지 않는다
  const checkoutFields = parseCheckoutFields(raw);
  const layout = raw.layout;
  if (!isObject(layout)) throw new SeatMapFileError('NOT_OBJECT');
  const version = layout.layoutVersion;
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 0 || version > U32_MAX) throw new SeatMapFileError('BAD_LAYOUT_VERSION');
  const rawSections = layout.sections;
  if (!Array.isArray(rawSections) || rawSections.length === 0) throw new SeatMapFileError('NO_SECTIONS');
  // 구역 표 sectionCount가 u16이라 전체 스냅샷에 실을 수 있는 구역은 65,535개까지다(구역 색인 0 ~ 65534)
  if (rawSections.length > U16_MAX) throw new SeatMapFileError('BAD_SECTION_RANGE');

  const sections: SectionRange[] = [];
  const found: SeatTables = { byId: new Map(), excludedById: new Map(), byIndex: new Map(), seenIds: new Set(), placed: [] };
  for (const [sectionIndex, sec] of (rawSections as unknown[]).entries()) {
    const section = parseSection(sec, sectionIndex);
    if (!section) continue;
    sections.push(section.range);
    yield* addSeats(found, section);
  }
  if (sections.length === 0) throw new SeatMapFileError('NO_SECTIONS');
  scoreSeats(layout.autoAssignFocus, found.placed);

  // 구역 범위가 서로 겹치면 안 된다(비트맵 색인이 한 구역에만 속해야 한다)
  const sorted = [...sections].sort((a, b) => a.from - b.from);
  for (let i = 1; i < sorted.length; i++) if (sorted[i]!.from <= sorted[i - 1]!.to) throw new SeatMapFileError('SECTION_RANGE_OVERLAP');

  const seatCount = sorted[sorted.length - 1]!.to + 1;
  return {
    config: { eventId, layoutVersion: String(version), seatCount, perAccountLimit: limit, saleEndsAtMs, ...(tierPrices !== undefined ? { tierPrices } : {}), ...(tierNames !== undefined ? { tierNames } : {}), ...checkoutFields },
    ...(saleOpensAtMs !== undefined ? { saleOpensAtMs } : {}),
    sectionCount: rawSections.length,
    sections,
    byId: found.byId,
    excludedById: found.excludedById,
    byIndex: found.byIndex,
  };
}

/**
 * 파는 중에 바뀌면 안 되는 것이 같은가(ADR-0610 결정 6): 구역 범위, 좌석 ID·색인·구역·등급·자동 배정 차례, 등급 가격.
 * 판매 제외·휠체어석·게이트·좌석 이름은 오픈 뒤에도 바꿀 수 있어 견주지 않는다
 */
export function sameSeatsOnSale(a: ParsedSeatMap, b: ParsedSeatMap): boolean {
  const ranges = (m: ParsedSeatMap) => JSON.stringify(m.sections);
  const prices = (m: ParsedSeatMap) => JSON.stringify(Object.entries(m.config.tierPrices ?? {}).sort(([x], [y]) => (x < y ? -1 : 1)));
  if (a.byIndex.size !== b.byIndex.size || ranges(a) !== ranges(b) || prices(a) !== prices(b)) return false;
  for (const [index, seat] of a.byIndex) {
    const next = b.byIndex.get(index);
    if (!next || next.seatId !== seat.seatId || next.sectionId !== seat.sectionId || next.tierId !== seat.tierId || next.autoScore !== seat.autoScore) return false;
  }
  return true;
}
