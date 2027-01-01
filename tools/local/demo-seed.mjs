// BAT-087 기본 합성 시드 적용기(docs/review/plans/BAT-087.md §5·§6 G5).
// - `--check`: 시드 파일의 참조·비밀 없음·개수 계약을 본다(클러스터 없이, DS-05)
// - `--apply`: ① 첫 관리자·패스키·promoter 부트스트랩 Job 둘 ② 공개·관리 API로 공연·회차·좌석맵·기기·판매 승인
//   ③ 개수를 다시 읽어 `--json`으로 낸다(created·counts·total)
// - 예외(로컬 데모 전용, 계획 '고침' 절·deploy/envs/demo/README.md): 공연장(place) 행과 스태프 배정(staff_assignment)은
//   공개 API가 없어 직접 SQL로 넣고, 기존 공연·회차·스태프를 찾는 읽기도 직접 SQL로 한다. 공연·회차·좌석맵은
//   공개 API로만 만들어 감사 기록·Outbox를 남긴다(계획 B12, M8).
// - 두 번 적용해도 계정·공연·회차·promoter·스태프·기기 수가 같다(키·제목·차례·이메일로 찾아 없을 때만 만든다).
//   회차는 시작 시각 차례로 찾는다(상대 시각은 적용마다 값이 달라져 epoch로 찾을 수 없다, RV-01).
//   두 번째에는 좌석맵을 다시 PUT하지 않는다(같은 배치를 덮어쓰지 않는다)
// - 회차 시각 넷(오픈·시작·종료·입장 시작)은 실행 시각 기준 상대 표기(`+2h`·`+1d6h`)만 쓰고 절대 ISO로 펼친다.
//   차례(지금 < 오픈 < 판매 종료 <= 입장 시작 <= 시작, 종료 >= 시작 + 러닝타임, ADR-0507)를 --check가 먼저 보고 어기면 --apply도 멈춘다
// - 판매 승인 요청에는 포스터·상세 이미지가 있어야 하고 오픈 시각이 지나지 않아야 한다. 그래서 이미지를 요청 전에 넣고,
//   오픈이 가까워졌거나 지났으면 요청 직전에 '지금 + 시드의 오픈 표기'로 고친다
// - 비밀·개인정보는 출력하지 않는다. 실패하면 exit 1이고 어느 단계가 실패했는지만 낸다
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEMO_CLUSTER, DEMO_GATEWAY_PORTS, DEMO_HOSTS, demoOrigins } from './demo-objects.mjs';
import { demoUuid, demoAuth, httpsJson, prepareDemoSecrets, readSeed, DEMO_CONTRACT_FILE, DEMO_SEED_FILE } from './demo-auth.mjs';
import { DEMO_IMAGE_IDS } from './demo-image-ids.mjs';
import { DEMO_VERIFICATION_START, demoVerificationResult } from './demo-verify.mjs';
import { DEFAULT_ROOT, ensureTool } from './tools.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** 상대 시각 표기(+2h·+1d·+1d6h·+30m). 단위는 d·h·m 차례로 붙인다. 모든 회차 시각은 이 표기만 쓴다(RV-01) */
const RELATIVE_TIME = /^([+-])(?:(\d+)d)?(?:(\d+)h)?(?:(\d+)m)?$/;
const TIME_UNIT_MS = { d: 86_400_000, h: 3_600_000, m: 60_000 };
/** 회차 시각 칸 넷. entryOpensAt만 없어도 된다 */
const EVENT_TIME_FIELDS = ['openAt', 'startAt', 'endAt', 'entryOpensAt'];
/** 판매는 회차 시작 24시간 전에 끝난다(core `registration.ts`의 `SALE_END_BEFORE_START_MS`와 같은 값) */
const SALE_END_BEFORE_START_MS = 24 * 60 * 60_000;
/** 승인 요청 직전에 오픈까지 이만큼도 남지 않았으면 오픈을 다시 잡는다(모든 공연의 요청·승인이 그 안에 끝난다) [가정] */
const OPEN_LEAD_MS = 90_000;
/** 로컬 데모 이미지 파생본 기준 폭·높이(파일은 `apps/web/public/{production|banner}/<id>/<폭>.<형식>`) */
const DEMO_IMAGE_DIMENSIONS = Object.freeze({ poster: [1280, 1706], detail: [1600, 900], banner: [1600, 600] });
/**
 * 로컬 demo 시드가 DB에 넣는 공연 이미지 고정 행.
 * `tools/local/demo-asset-derivatives.mjs`가 `apps/web/public/production/<id>/<폭>.<avif|webp>`를 만든다.
 */
export const DEMO_PRODUCTION_IMAGE_SEED = Object.freeze({
  e1: { poster: { id: DEMO_IMAGE_IDS.productions.e1.poster, alt: 'LUMEN 콘서트 2026 서울 포스터' }, detail: { id: DEMO_IMAGE_IDS.productions.e1.detail, alt: '피켓 아레나 전경' } },
  e2: { poster: { id: DEMO_IMAGE_IDS.productions.e2.poster, alt: '가을 야외 페스티벌 포스터' }, detail: { id: DEMO_IMAGE_IDS.productions.e2.detail, alt: '피켓 야외무대 전경' } },
  e3: { poster: { id: DEMO_IMAGE_IDS.productions.e3.poster, alt: '소극장 뮤지컬 포스터' }, detail: { id: DEMO_IMAGE_IDS.productions.e3.detail, alt: '피켓 소극장 전경' } },
  e4: { poster: { id: DEMO_IMAGE_IDS.productions.e4.poster, alt: '팬미팅 포스터' }, detail: { id: DEMO_IMAGE_IDS.productions.e4.detail, alt: '피켓 홀 전경' } },
});
/** 로컬 demo 홈 배너 고정 행(파생본은 `apps/web/public/banner/<imageId>/<폭>.<형식>`) */
export const DEMO_BANNER_SEED = Object.freeze([
  { key: 'e1', productionKey: 'e1', imageId: DEMO_IMAGE_IDS.banners.e1, title: 'LUMEN 콘서트 2026 서울', alt: 'LUMEN 콘서트 2026 서울 배너' },
  { key: 'e2', productionKey: 'e2', imageId: DEMO_IMAGE_IDS.banners.e2, title: '가을 야외 페스티벌', alt: '가을 야외 페스티벌 배너' },
  { key: 'e3', productionKey: 'e3', imageId: DEMO_IMAGE_IDS.banners.e3, title: '소극장 뮤지컬', alt: '소극장 뮤지컬 배너' },
]);

/**
 * 로컬 demo 이미지 시드 행(DB에 넣을 값)을 만든다.
 * 이미지 ID는 `apps/web/public`의 파생본 경로와 고정 UUID로 같아야 화면이 404 없이 그린다.
 * @param {{ seed: any, productionIds: Record<string, string | undefined>, promoterIds: Record<string, string | undefined>, actorId: string, now: Date }} o
 */
export function demoImageSeedRows(o) {
  const { seed, productionIds, promoterIds, actorId, now } = o;
  if (!actorId) throw new Error('데모 이미지 시드에 actorId가 필요하다');
  const images = [];
  for (const [productionKey, assets] of Object.entries(DEMO_PRODUCTION_IMAGE_SEED)) {
    const production = seed.productions.find((p) => p.key === productionKey);
    const productionId = productionIds[productionKey];
    const promoterId = promoterIds[productionKey];
    if (!production) throw new Error(`이미지 시드 공연 ${productionKey}가 시드에 없다`);
    if (!productionId || !promoterId) throw new Error(`이미지 시드 공연 ${productionKey}의 DB 행이 없다`);
    images.push(
      { id: assets.poster.id, productionId, promoterId, kind: 'POSTER', alt: assets.poster.alt, order: 0, width: DEMO_IMAGE_DIMENSIONS.poster[0], height: DEMO_IMAGE_DIMENSIONS.poster[1], version: 1 },
      { id: assets.detail.id, productionId, promoterId, kind: 'DETAIL', alt: assets.detail.alt, order: 0, width: DEMO_IMAGE_DIMENSIONS.detail[0], height: DEMO_IMAGE_DIMENSIONS.detail[1], version: 1 },
    );
  }
  const displayFrom = new Date(now.getTime() - 24 * 60 * 60_000).toISOString();
  const displayUntil = new Date(now.getTime() + 30 * 24 * 60 * 60_000).toISOString();
  const banners = DEMO_BANNER_SEED.map((b, i) => {
    const production = seed.productions.find((p) => p.key === b.productionKey);
    const productionId = productionIds[b.productionKey];
    if (!production || !productionId) throw new Error(`배너 시드 공연 ${b.productionKey}가 없다`);
    return {
      id: demoUuid(`banner:${b.key}`),
      productionId,
      imageId: b.imageId,
      imageKey: `banner/${b.imageId}/1280.webp`,
      alt: b.alt,
      title: b.title ?? production.title,
      sortOrder: i,
      displayFrom,
      displayUntil,
      createdBy: actorId,
      updatedBy: actorId,
    };
  });
  return { images, banners };
}

/**
 * 상대 표기 하나를 밀리초로 읽는다. 상대 표기가 아니면 null이다(절대 ISO·'내일' 같은 값).
 * @param {string} value
 */
export function relativeSeedTimeMs(value) {
  const text = String(value ?? '').trim();
  const m = RELATIVE_TIME.exec(text);
  if (!m || !/\d/.test(text)) return null;
  const total = Number(m[2] ?? 0) * TIME_UNIT_MS.d + Number(m[3] ?? 0) * TIME_UNIT_MS.h + Number(m[4] ?? 0) * TIME_UNIT_MS.m;
  return (m[1] === '-' ? -1 : 1) * total;
}

/**
 * 시드의 시각 값 하나를 Date로 읽는다. 상대 표기(`+2h`)는 now 기준이고, 절대 ISO는 그대로 쓴다.
 * `checkSeed`는 절대 ISO를 받지 않는다(시드가 늙지 않게 모든 시각을 상대 표기로 둔다).
 * @param {string} value @param {Date} now @param {string} what 오류 메시지에 쓸 자리
 */
export function seedTime(value, now = new Date(), what = '시각') {
  const text = String(value ?? '').trim();
  if (!text) throw new Error(`${what}이 비었다`);
  const rel = relativeSeedTimeMs(text);
  if (rel !== null) return new Date(now.getTime() + rel);
  const at = Date.parse(text);
  if (Number.isNaN(at)) throw new Error(`${what}을 읽지 못했다: ${text}(상대 표기 '+2h'나 절대 ISO를 쓴다)`);
  return new Date(at);
}

/**
 * 판매 승인을 요청하기 전에 고칠 오픈 시각(ISO). 오픈까지 충분히 남았으면 null이다(고치지 않는다).
 * @param {number} openAtMs 지금 회차의 오픈 시각 @param {string} seedOpenAt 시드의 상대 표기(`+2m`) @param {Date} now
 */
export function renewedOpenAt(openAtMs, seedOpenAt, now) {
  return openAtMs >= now.getTime() + OPEN_LEAD_MS ? null : seedTime(seedOpenAt, now, 'openAt').toISOString();
}

/** 시드의 회차 시각을 실행 시각 기준 절대 ISO로 펼친다(원본 시드 객체는 바꾸지 않는다) */
export function resolveSeedTimes(seed, now = new Date()) {
  return {
    ...seed,
    events: (seed.events ?? []).map((e) => ({
      ...e,
      openAt: seedTime(e.openAt, now, `회차 ${e.key}의 openAt`).toISOString(),
      startAt: seedTime(e.startAt, now, `회차 ${e.key}의 startAt`).toISOString(),
      endAt: seedTime(e.endAt, now, `회차 ${e.key}의 endAt`).toISOString(),
      ...(e.entryOpensAt === undefined ? {} : { entryOpensAt: seedTime(e.entryOpensAt, now, `회차 ${e.key}의 entryOpensAt`).toISOString() }),
    })),
  };
}

/** 시드 파일 하나를 읽고 검사한다. password·totp·privateKey 같은 값 칸이 있으면 실패(DS-05) */
export function checkSeed(file = DEMO_SEED_FILE, now = new Date()) {
  const seed = readSeed(file);
  const problems = [];
  const text = readFileSync(file, 'utf8');
  for (const bad of ['password:', 'totp:', 'privateKey:', 'credentialId:', 'secret:']) {
    if (text.toLowerCase().includes(bad)) problems.push(`시드에 비밀 값 칸이 있다: ${bad}`);
  }
  for (const a of seed.accounts) {
    if (a.kind === 'admin') {
      if (!a.passwordEnv) problems.push(`관리 계정 ${a.key}에 passwordEnv가 없다`);
      if (!a.totpEnv) problems.push(`관리 계정 ${a.key}에 totpEnv가 없다`);
      if (!/@(?:example\.test|example\.com|peaket\.test)$/.test(a.email ?? '')) problems.push(`관리 계정 ${a.key}의 email이 example.test·peaket.test가 아니다(실제 이메일 금지)`);
    } else if (!/(?:example\.test|example\.com|peaket\.test)$/.test(a.email ?? '')) {
      problems.push(`${a.kind === 'staff' ? '스태프' : '팬'} ${a.key}의 email이 example.test·peaket.test가 아니다(실제 이메일 금지)`);
    }
    if (a.kind === 'staff' && !a.displayName) problems.push(`스태프 계정 ${a.key}에 displayName이 없다`);
    if (a.phone) problems.push(`계정 ${a.key}에 전화번호 값이 있다(실제 개인정보 금지)`);
  }
  for (const p of seed.adminPasskeys ?? []) {
    if (!p.credentialEnv || !p.privateKeyEnv) problems.push(`패스키 ${p.accountKey}에 credentialEnv·privateKeyEnv가 없다`);
  }
  // 모든 회차 시각(오픈·시작·종료·입장 시작)은 상대 표기여야 한다. 절대 날짜가 하나라도 남으면 시드가 늙어
  // 언젠가 422로 멈춘다(RV-01). 읽지 못하는 표기도 여기서 잡는다
  for (const e of seed.events ?? []) {
    for (const field of EVENT_TIME_FIELDS) {
      const value = e[field];
      if (value === undefined) {
        if (field !== 'entryOpensAt') problems.push(`회차 ${e.key}에 ${field}가 없다`);
        continue;
      }
      if (relativeSeedTimeMs(value) === null) problems.push(`회차 ${e.key}의 ${field}(${value})가 절대 시각이다: 상대 표기('+2h'·'+1d'·'+1d6h')만 쓴다`);
    }
  }
  // 펼친 시각의 차례를 본다: 지금 < 오픈 < 판매 종료(시작 24시간 전) <= 입장 시작 <= 시작, 종료 >= 시작 + 러닝타임(core `checkEventDraft`와 같은 규칙).
  // 어기면 --apply가 422로 멈추기 전에 --check가 먼저 알린다
  let events = [];
  try {
    events = resolveSeedTimes(seed, now).events;
  } catch (e) {
    problems.push(e instanceof Error ? e.message : String(e));
  }
  for (const e of events) {
    const raw = (field) => seed.events.find((x) => x.key === e.key)?.[field] ?? e[field];
    const open = Date.parse(e.openAt);
    const start = Date.parse(e.startAt);
    const end = Date.parse(e.endAt);
    const entry = e.entryOpensAt === undefined ? null : Date.parse(e.entryOpensAt);
    if (!(start < end)) problems.push(`회차 ${e.key}의 startAt(${raw('startAt')})이 endAt(${raw('endAt')})보다 늦거나 같다`);
    const runningMinutes = Number((seed.productions ?? []).find((p) => p.key === e.productionKey)?.runningMinutes ?? 0);
    if (start < end && end < start + runningMinutes * 60_000) problems.push(`회차 ${e.key}의 endAt(${raw('endAt')})이 시작 + 러닝타임(${runningMinutes}분)보다 이르다`);
    if (entry !== null && entry < start - SALE_END_BEFORE_START_MS) problems.push(`회차 ${e.key}의 entryOpensAt(${raw('entryOpensAt')})이 판매 종료(시작 24시간 전)보다 이르다`);
    if (entry !== null && !(entry <= start)) problems.push(`회차 ${e.key}의 entryOpensAt(${raw('entryOpensAt')})이 startAt(${raw('startAt')})보다 늦다`);
    if (!(now.getTime() < open)) problems.push(`회차 ${e.key}의 openAt(${raw('openAt')})이 지난 시각이다: 오픈은 지금보다 미래여야 등록된다`);
    else if (!(open < start - SALE_END_BEFORE_START_MS)) problems.push(`회차 ${e.key}의 openAt(${raw('openAt')})이 판매 종료(시작 24시간 전)보다 늦다`);
  }
  const seatCounts = seatCountsOf(seed);
  return {
    ok: problems.length === 0,
    problems,
    counts: {
      accounts: seed.accounts.length,
      fans: seed.accounts.filter((a) => a.kind === 'fan').length,
      staffAccounts: seed.accounts.filter((a) => a.kind === 'staff').length,
      admins: seed.accounts.filter((a) => a.kind === 'admin').length,
      passkeys: (seed.adminPasskeys ?? []).length,
      promoters: (seed.promoters ?? []).length,
      productions: (seed.productions ?? []).length,
      events: (seed.events ?? []).length,
      seatMaps: (seed.seatMaps ?? []).length,
      seats: seatCounts.seats,
      wheelchairSeats: seatCounts.wheelchair,
      staff: (seed.staff ?? []).length,
      devices: (seed.staff ?? []).reduce((n, s) => n + (s.devices ?? []).length, 0),
    },
  };
}

/** 좌석맵 구역을 펼쳐 좌석·휠체어석 수를 센다(copyOf는 원본을 센다) */
export function seatCountsOf(seed) {
  let seats = 0;
  let wheelchair = 0;
  for (const map of seed.seatMaps) {
    // 복제(copyOf)는 원본 좌석을 다시 세지 않는다
    if (map.copyOf) continue;
    const base = map;
    for (const sec of base.sections ?? []) {
      seats += Number(sec.rows ?? 0) * Number(sec.seatsPerRow ?? 0);
      wheelchair += Number(sec.wheelchairSeats ?? 0);
    }
  }
  return { seats, wheelchair };
}

/** 로컬 demo 좌석 한 칸 간격(cm). 좌석맵 엔진의 `SEAT_CM`(50)과 같아야 지름 40cm 좌석 사이에 10cm 틈이 생긴다 */
export const DEMO_SEAT_PITCH_CM = 50;
/** 로컬 demo 구역 배치: 세 열·두 줄, 구역 사이 간격과 캔버스 여백(cm) */
const DEMO_SECTION_COLUMNS = 3;
const DEMO_SECTION_X_STEP_CM = 850;
const DEMO_SECTION_Y_STEP_CM = 1600;
const DEMO_SECTION_MARGIN_X_CM = 100;
const DEMO_SECTION_MARGIN_Y_CM = 120;
const DEMO_CANVAS_MARGIN_CM = 100;

/** 시드의 좌석맵 하나를 API 본문으로 펼친다(구역·줄·번 범위 → 좌석 배열) */
export function expandSeatMap(seed, map) {
  const byKey = new Map(seed.seatMaps.map((s) => [s.key, s]));
  const base = map.copyOf ? byKey.get(map.copyOf) : map;
  if (!base?.sections) throw new Error(`좌석맵 ${map.key}의 원본(${map.copyOf})을 찾지 못했다`);
  const sections = [];
  let index = 0;
  for (const sec of base.sections) {
    const rows = Number(sec.rows ?? 0);
    const per = Number(sec.seatsPerRow ?? 0);
    const col = sections.length % DEMO_SECTION_COLUMNS;
    const level = Math.floor(sections.length / DEMO_SECTION_COLUMNS);
    const startX = DEMO_SECTION_MARGIN_X_CM + col * DEMO_SECTION_X_STEP_CM;
    const startY = DEMO_SECTION_MARGIN_Y_CM + level * DEMO_SECTION_Y_STEP_CM;
    const pad = DEMO_SEAT_PITCH_CM / 2;
    const width = per * DEMO_SEAT_PITCH_CM - pad;
    const height = rows * DEMO_SEAT_PITCH_CM - pad;
    const seats = [];
    for (let r = 0; r < rows; r += 1) {
      for (let n = 1; n <= per; n += 1) {
        seats.push({
          seatId: `${sec.code}-${r + 1}-${n}`,
          index: index++,
          row: `${sec.code}${r + 1}`,
          number: n,
          x: startX + (n - 1) * DEMO_SEAT_PITCH_CM,
          y: startY + r * DEMO_SEAT_PITCH_CM,
          tierId: sec.grade,
          ...(n <= Number(sec.wheelchairSeats ?? 0) && r === rows - 1 ? { wheelchair: true } : {}),
        });
      }
    }
    sections.push({
      sectionId: sec.code,
      name: sec.name ?? sec.code,
      level: String(sec.level ?? '1'),
      shape: { kind: 'RECT', points: [[startX - pad, startY - pad], [startX + width, startY - pad], [startX + width, startY + height], [startX - pad, startY + height]] },
      fillRule: { method: 'GRID', rows, seatsPerRow: per },
      tierId: sec.grade,
      ...(sec.gateZone ? { gateZone: sec.gateZone } : {}),
      label: { x: startX, y: startY - pad - 15 },
      seatIndexRange: { from: index - seats.length, to: index - 1 },
      seats,
    });
  }
  return { canvas: canvasOf(base), sections };
}

/**
 * 시드 회차 하나의 purchase-svc 좌석맵 판 파일 내용(JSON). purchase-svc는 `PEAKET_SEATMAP_DIR`의
 * `{eventId}.json`을 읽고 `perAccountLimit`·`saleEndsAt`·선택 `tierPrices`·`layout`을 요구한다
 * (services/purchase-svc/src/modules/inventory/domain/seat-layout.ts `parseEventSeatMapFile`).
 * core 배치본을 넘기지 않는 옛 호출·시험을 위해 결정적 UUID 경로를 남긴다(같은 회차·좌석은 같은 UUID, 시드의 읽기 쉬운 ID는 label에 남긴다).
 * @param {any} seed 펼친 시각의 시드(resolveSeedTimes)
 * @param {any} event 시드 회차
 * @param {any} map 시드 좌석맵
 * @param {string} eventId core가 만든 회차 ID
 * @param {any} [coreLayout] core가 저장해 돌려준 좌석맵(`SeatMapLayoutView`). 주면 좌석 ID·판 번호를 그대로 쓴다
 */
export function purchaseSeatMapFile(seed, event, map, eventId, coreLayout) {
  const expanded = expandSeatMap(seed, map);
  let layout;
  if (coreLayout && Array.isArray(coreLayout.sections)) {
    // core는 저장할 때 좌석 ID를 UUIDv7로 새로 매긴다(assignSeatIds). purchase 판 파일도 같은 좌석 ID를 써야 홀드 요청이 통과한다.
    // 시드의 읽기 쉬운 좌석 ID는 label로 남긴다.
    const labels = new Map();
    for (const sec of expanded.sections) for (const seat of sec.seats) labels.set(seat.index, seat.seatId);
    const version = Number.isInteger(coreLayout.layoutVersion) && coreLayout.layoutVersion >= 1 ? coreLayout.layoutVersion : 1;
    layout = {
      layoutVersion: version,
      sections: coreLayout.sections.map((sec) => {
        const seats = Array.isArray(sec.seats) ? sec.seats : [];
        const range = sec.seatIndexRange ?? (seats.length > 0 ? { from: seats[0].index, to: seats[seats.length - 1].index } : undefined);
        return {
          sectionId: sec.sectionId,
          name: sec.name ?? sec.sectionId,
          ...(sec.level !== undefined ? { level: String(sec.level) } : {}),
          ...(sec.shape ? { shape: { kind: sec.shape.kind, points: sec.shape.points.map((p) => [p[0], p[1]]) } } : {}),
          ...(sec.fillRule !== undefined ? { fillRule: sec.fillRule } : {}),
          ...(sec.tierId !== undefined ? { tierId: sec.tierId } : {}),
          ...(sec.gateZone !== undefined ? { gateZone: sec.gateZone } : {}),
          ...(sec.label !== undefined ? { label: { ...sec.label } } : {}),
          ...(range !== undefined ? { seatIndexRange: { from: range.from, to: range.to } } : {}),
          seats: seats.map((seat) => {
            const label = labels.get(seat.index);
            return {
              seatId: seat.seatId,
              index: seat.index,
              ...(label !== undefined ? { label } : {}),
              row: seat.row,
              number: seat.number,
              x: seat.x,
              y: seat.y,
              ...(seat.tierId !== undefined ? { tierId: seat.tierId } : {}),
              ...(seat.wheelchair === true ? { wheelchair: true } : {}),
              ...(seat.unavailable === true ? { unavailable: true } : {}),
              ...(seat.restrictedView === true ? { restrictedView: true } : {}),
              ...(seat.gateZone !== undefined ? { gateZone: seat.gateZone } : {}),
            };
          }),
        };
      }),
    };
  } else {
    for (const sec of expanded.sections) {
      for (const seat of sec.seats) {
        seat.label = seat.seatId;
        seat.seatId = demoUuid(`seat:${eventId}:${seat.seatId}`);
      }
    }
    // core가 첫 발행 때 쓰는 판 번호는 1이다(옛 결정적 UUID 경로와 같다)
    layout = { layoutVersion: 1, sections: expanded.sections };
  }
  const startsAtMs = Date.parse(event.startAt);
  if (!Number.isFinite(startsAtMs)) throw new Error(`회차 ${event.key}의 시작 시각을 읽지 못했다: ${event.startAt}`);
  return {
    perAccountLimit: Number(event.perPersonLimit ?? 4),
    // 회차 판매는 시작 24시간 전에 끝난다(core saleEndsAt과 같은 값). 화면·구매 세션 서명의 판매 구간과 맞춘다
    saleEndsAt: new Date(startsAtMs - SALE_END_BEFORE_START_MS).toISOString(),
    tierPrices: Object.fromEntries(Object.entries(event.prices ?? {}).map(([tierId, price]) => [tierId, Number(price)])),
    layout,
  };
}

/**
 * 시드 회차들의 purchase-svc 좌석맵 판 파일을 `write(path, text)`로 쓴다.
 * 시드는 core의 공개 파일(`/var/peaket/public`)만 만들 수 있어 purchase 파드의 자리를 따로 채운다(로컬 데모 전용).
 * @param {any} seed 펼친 시각의 시드
 * @param {Array<{ eventKey: string, eventId: string }>} targets 회차 ID가 있는 시드 회차
 * @param {(path: string, text: string) => void} write 파일 쓰기
 * @param {Record<string, any>} [layoutsByEventKey] 회차 키 → core가 저장한 좌석맵(`SeatMapLayoutView`)
 * @returns {number} 쓴 파일 수
 */
export function syncPurchaseSeatMaps(seed, targets, write, layoutsByEventKey = {}) {
  let written = 0;
  for (const t of targets) {
    const event = seed.events.find((e) => e.key === t.eventKey);
    const map = seed.seatMaps.find((m) => m.eventKey === t.eventKey);
    if (!event || !map) throw new Error(`시드에 회차 ${t.eventKey}의 좌석맵이 없다`);
    write(`/tmp/seatmaps/${t.eventId}.json`, JSON.stringify(purchaseSeatMapFile(seed, event, map, t.eventId, layoutsByEventKey?.[t.eventKey])));
    written += 1;
  }
  return written;
}

/** 구역 배치(세 열)가 캔버스를 넘지 않게 필요한 크기로 늘린다 */
function canvasOf(base) {
  const sections = base.sections ?? [];
  const levels = Math.max(1, Math.ceil(sections.length / DEMO_SECTION_COLUMNS));
  const maxRows = Math.max(0, ...sections.map((s) => Number(s.rows ?? 0)));
  const maxPer = Math.max(0, ...sections.map((s) => Number(s.seatsPerRow ?? 0)));
  const pad = DEMO_SEAT_PITCH_CM / 2;
  const width = Math.max(
    Number(base.canvas?.width ?? 0),
    DEMO_SECTION_MARGIN_X_CM + (DEMO_SECTION_COLUMNS - 1) * DEMO_SECTION_X_STEP_CM + maxPer * DEMO_SEAT_PITCH_CM - pad + DEMO_CANVAS_MARGIN_CM,
  );
  const height = Math.max(
    Number(base.canvas?.height ?? 0),
    DEMO_SECTION_MARGIN_Y_CM + (levels - 1) * DEMO_SECTION_Y_STEP_CM + maxRows * DEMO_SEAT_PITCH_CM - pad + DEMO_CANVAS_MARGIN_CM,
  );
  return { width, height };
}

const kubeconfig = () => process.env.PEAKET_KUBECONFIG || join(DEFAULT_ROOT, `kubeconfig-${process.env.PEAKET_DEMO_CLUSTER || process.env.PEAKET_CLUSTER || DEMO_CLUSTER}`);
/** kubectl 한 번(전용 kubeconfig) */
async function kubectl(args, o = {}) {
  const k = await ensureTool('kubectl');
  return execFileSync(k, ['--kubeconfig', kubeconfig(), ...args], { encoding: 'utf8', stdio: o.input !== undefined ? ['pipe', 'pipe', 'inherit'] : ['ignore', 'pipe', 'pipe'], ...o });
}

const sqlLiteral = (value) => `'${String(value).replaceAll("'", "''")}'`;

/** pg-simulator의 포트원 예금주를 제어 API로 등록한다. 이름·계좌는 파드 안에서만 쓰고 밖으로 출력하지 않는다 */
async function registerPayoutHolder(bankCode, accountNumber, holderName) {
  // 포트원 플랫폼은 은행 코드가 아니라 열거 이름으로 찾는다(88 신한). 다른 코드를 쓰려면 표를 늘린다
  const bank = { 88: 'SHINHAN' }[bankCode];
  if (!bank) throw new Error(`데모 예금주 등록이 모르는 은행 코드다: ${bankCode}`);
  const body = JSON.stringify({ bank, accountNumber, holderName });
  const script =
    "const k=process.env.PG_SIMULATOR_SECRET_KEY;" +
    "fetch('http://127.0.0.1:8790/sim/portone/bank-account-holders',{method:'POST',headers:{'content-type':'application/json',authorization:'Basic '+Buffer.from(k+':').toString('base64')}," +
    `body:${JSON.stringify(body)}}).then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))`;
  await kubectl(['-n', 'purchase', 'exec', 'deploy/pg-simulator', '--', 'node', '-e', script], { quiet: true });
}

/** 데모 PostgreSQL에 SQL 한 번(로컬 데모 전용 예외). 여러 행은 `|`로 잇고 한 줄에 하나씩 돌려준다 */
async function psql(db, statement) {
  const out = await kubectl(['-n', 'purchase', 'exec', 'deploy/demo-postgres', '--', 'psql', '-U', 'postgres', '-d', db, '-v', 'ON_ERROR_STOP=1', '-tA', '-c', statement], { quiet: true });
  return String(out)
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * bundle 파드의 한 경로에 파일 하나를 쓴다(로컬 데모 전용 예외). 표준 입력으로 넘긴다.
 * purchase-svc의 `PEAKET_SEATMAP_DIR=/tmp/seatmaps`는 core의 `/var/peaket/public`과 다른 파드·자리다.
 */
function writePurchaseSeatMap(path, text) {
  kubectl(['-n', 'purchase', 'exec', '-i', 'deploy/bundle', '--', 'sh', '-c', `mkdir -p '${dirname(path)}' && cat > '${path}'`], { input: text, quiet: true });
}

/** 부트스트랩 Job 하나를 지우고 다시 만든 뒤 끝날 때까지 본다 */
async function runBootstrapJob(o) {
  const job = {
    apiVersion: 'batch/v1',
    kind: 'Job',
    metadata: { name: o.name, namespace: 'core', labels: { 'app.kubernetes.io/part-of': 'peaket-demo' } },
    spec: {
      backoffLimit: 0,
      ttlSecondsAfterFinished: 600,
      template: {
        metadata: { labels: { 'app.kubernetes.io/name': o.name, 'app.kubernetes.io/part-of': 'peaket-demo' } },
        spec: {
          restartPolicy: 'Never',
          automountServiceAccountToken: false,
          securityContext: { runAsNonRoot: true, runAsUser: 1000, runAsGroup: 1000, seccompProfile: { type: 'RuntimeDefault' } },
          containers: [
            {
              name: 'bootstrap',
              image: o.image,
              imagePullPolicy: 'Never',
              command: ['node', 'scripts/seed-demo.mjs', '--apply'],
              env: [{ name: 'PEAKET_ENV', value: 'local' }, { name: 'PEAKET_DEMO_BOOTSTRAP_FILE', value: '/etc/peaket/bootstrap/bootstrap.json' }],
              envFrom: [{ secretRef: { name: o.secret } }],
              volumeMounts: [{ name: 'bootstrap', mountPath: '/etc/peaket/bootstrap', readOnly: true }],
              resources: { requests: { cpu: '100m', memory: '256Mi' }, limits: { memory: '512Mi' } },
              securityContext: { allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, runAsNonRoot: true, capabilities: { drop: ['ALL'] }, seccompProfile: { type: 'RuntimeDefault' } },
            },
          ],
          volumes: [{ name: 'bootstrap', secret: { secretName: 'demo-bootstrap' } }],
        },
      },
    },
  };
  await kubectl(['-n', 'core', 'delete', 'job', o.name, '--ignore-not-found', '--wait=true']);
  await kubectl(['-n', 'core', 'create', '-f', '-'], { input: JSON.stringify(job) });
  const until = Date.now() + 300_000;
  while (Date.now() < until) {
    const status = JSON.parse(await kubectl(['-n', 'core', 'get', 'job', o.name, '-o', 'json'], { quiet: true })).status ?? {};
    if (status.succeeded >= 1) return;
    if (status.failed >= 1) {
      let logs = '';
      try {
        logs = await kubectl(['-n', 'core', 'logs', `job/${o.name}`, '--tail=40'], { quiet: true });
      } catch {}
      throw new Error(`${o.name} 부트스트랩이 실패했다\n${logs}`);
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`${o.name} 부트스트랩이 300초 안에 끝나지 않았다`);
}

/** 데모 접속 정보(demo-auth와 같은 파일). 없으면 포트 기본값 */
function contract() {
  if (existsSync(DEMO_CONTRACT_FILE)) return JSON.parse(readFileSync(DEMO_CONTRACT_FILE, 'utf8'));
  return { hosts: DEMO_HOSTS, ports: DEMO_GATEWAY_PORTS };
}

const cookieHeader = (cookies) => cookies.map((c) => `${c.name}=${c.value}`).join('; ');

/** API 한 번. 2xx가 아니면 상태·경로만 담아 실패한다(본문에 비밀이 있을 수 있어 그대로 싣지 않는다) */
async function api(o) {
  const res = await httpsJson(o);
  if (res.status < 200 || res.status >= 300) throw new Error(`${o.method} ${o.path} → ${res.status}`);
  return res.json;
}

/** 데모 공연장(place) 행을 직접 SQL로 보장한다(공연장을 만드는 공개 API가 없다, 로컬 데모 전용 예외) */
async function ensurePlaces(seed, promoterId) {
  const byName = new Map();
  const names = [...new Set(seed.productions.map((p) => p.placeName))];
  for (const name of names) {
    const prod = seed.productions.find((p) => p.placeName === name);
    const id = demoUuid(`place:${name}`);
    await psql(
      'peaket_demo_core',
      `insert into place (id, name, address, region, status, created_by) values (${sqlLiteral(id)}, ${sqlLiteral(name)}, ${sqlLiteral(prod.placeAddress)}, '서울', 'ACTIVE', ${sqlLiteral(promoterId)}) on conflict (id) do nothing`,
    );
    byName.set(name, id);
  }
  return byName;
}

/** 공연·회차를 SQL로 읽는다(파트너 목록·상세 API가 아직 없어 키를 찾는 읽기만 예외로 한다) */
async function readProductions(promoterId) {
  const rows = await psql('peaket_demo_core', `select id, title, sale_review, sale_approved_at is not null from production where promoter_id = ${sqlLiteral(promoterId)}`);
  return rows.map((line) => {
    const [id, title, saleReview, approvedBefore] = line.split('|');
    return { id, title, saleReview, approvedBefore: approvedBefore === 't' };
  });
}

/** 한 공연의 회차를 SQL로 읽는다(시작 시각 차례로 시드 회차와 잇는다) */
async function readEvents(productionId) {
  const rows = await psql('peaket_demo_core', `select id, extract(epoch from starts_at)::bigint from event where production_id = ${sqlLiteral(productionId)} order by starts_at, id`);
  return rows.map((line) => {
    const [id, epoch] = line.split('|');
    return { id, epoch: Number(epoch) };
  });
}

/**
 * 기존 회차 행과 시드 회차를 시작 시각 차례로 잇는다. 시드 시각이 상대 표기라 적용마다 펼친 값이 달라져
 * epoch로 찾을 수 없다(RV-01). 한 공연의 회차는 한 요청으로 모두 만들어지므로 개수와 차례가 같다
 * @param {Array<{ key: string, startAt: string }>} events 펼친 시드 회차
 * @param {Array<{ id: string, epoch: number }>} rows DB 회차
 * @returns {Array<[string, string]>} 시드 key → 회차 ID(모자라면 있는 것만)
 */
export function matchSeedEvents(events, rows) {
  const wanted = [...events].sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
  const ordered = [...rows].sort((a, b) => a.epoch - b.epoch);
  return wanted.flatMap((e, i) => (ordered[i] ? [[e.key, ordered[i].id]] : []));
}

/** 한 공연의 회차마다 지금 오픈 시각과 판(회차 고치기의 If-Match)을 SQL로 읽는다 */
async function readEventOpens(productionId) {
  const rows = await psql('peaket_demo_core', `select id, (extract(epoch from open_at) * 1000)::bigint, version from event where production_id = ${sqlLiteral(productionId)}`);
  return new Map(
    rows.map((line) => {
      const [id, openAtMs, version] = line.split('|');
      return [id, { openAtMs: Number(openAtMs), version }];
    }),
  );
}

/** 공연에 배치본(좌석맵)이 이미 있는지(회차의 venue_id가 채워졌는지) */
async function hasLayout(productionId) {
  const rows = await psql('peaket_demo_core', `select 1 from event where production_id = ${sqlLiteral(productionId)} and venue_id is not null limit 1`);
  return rows.length > 0;
}

/** 계정 ID를 이메일로 읽는다(identity DB, 읽기만). kind로 팬·스태프 계정을 가른다 */
async function readAccountIds(emails, kind = 'fan') {
  if (emails.length === 0) return new Map();
  const rows = await psql('peaket_demo_identity', `select id, email from account where kind = ${sqlLiteral(kind)} and email in (${emails.map(sqlLiteral).join(', ')})`);
  return new Map(rows.map((line) => {
    const [id, email] = line.split('|');
    return [email, id];
  }));
}

/** 스태프 계정 본인확인 행(로컬 데모 전용, 실제 본인확인 기관 없이 수락 조건을 채운다) */
async function markStaffVerified(accountId, email) {
  const ci = createHash('sha256').update(`demo-staff-ci:${email}`).digest('hex');
  const pid = createHash('sha256').update(`demo-staff-pid:${email}`).digest('hex');
  await psql(
    'peaket_demo_identity',
    `insert into identity_verification (account_id, ci_hmac, ci_hmac_key_version, pid, pid_key_version, pid_prev, verified_at, source_record)
     values (${sqlLiteral(accountId)}, decode(${sqlLiteral(ci)}, 'hex'), 1, decode(${sqlLiteral(pid)}, 'hex'), 1, null, now(), 'demo-staff')
     on conflict (account_id) do nothing`,
  );
}

/** 스태프 배정을 직접 SQL로 넣는다(파트너 초대 API가 없다, 로컬 데모 전용 예외). 이미 있으면 0 */
async function insertStaffAssignment(o) {
  const exists = await psql('peaket_demo_identity', `select 1 from staff_assignment where event_id = ${sqlLiteral(o.eventId)} and account_id = ${sqlLiteral(o.accountId)} limit 1`);
  if (exists.length) return 0;
  await psql(
    'peaket_demo_identity',
    `insert into staff_assignment (id, account_id, event_id, promoter_id, role, invite_email, invite_token_hash, invite_expires_at, invited_by, valid_from, valid_until, status, accepted_at, consent_version)
     values (${sqlLiteral(demoUuid(`staff:${o.eventId}:${o.accountId}`))}, ${sqlLiteral(o.accountId)}, ${sqlLiteral(o.eventId)}, ${sqlLiteral(o.promoterId)}, ${sqlLiteral(o.role)}, null, null, now() + interval '365 days', ${sqlLiteral(o.invitedBy)}, now(), now() + interval '365 days', 'ASSIGNED', now(), 'demo-v1')
     on conflict (event_id, account_id) do nothing`,
  );
  return 1;
}

/**
 * 시드 밖 데모 공연 하나에 포스터와 상세 이미지를 한 장씩 넣는 SQL(로컬 데모 전용 예외). 판매 승인 요청 전에 부른다(ADR-0507 결정 4).
 * 포스터가 이미 있거나 같은 ID의 이미지가 있으면 그대로 둔다. ID는 `apps/web/public/production/<id>`에 파일이 있는 것을 쓴다.
 * @param {{ productionId: string, title: string, posterId: string, detailId: string }} o
 */
export function demoReviewImagesSql(o) {
  const row = (id, kind, alt, [width, height]) => `(${sqlLiteral(id)}::uuid, ${sqlLiteral(kind)}, ${sqlLiteral(alt)}, ${width}, ${height})`;
  return `insert into production_image (id, production_id, promoter_id, kind, alt, display_order, width, height, version, created_at, updated_at)
    select v.id, p.id, p.promoter_id, v.kind, v.alt, 0, v.width, v.height, 1, now(), now()
      from production p, (values ${row(o.posterId, 'POSTER', `${o.title} 포스터`, DEMO_IMAGE_DIMENSIONS.poster)}, ${row(o.detailId, 'DETAIL', `${o.title} 상세 이미지`, DEMO_IMAGE_DIMENSIONS.detail)}) as v(id, kind, alt, width, height)
     where p.id = ${sqlLiteral(o.productionId)}::uuid
    on conflict do nothing`;
}

/** 로컬 demo 이미지·배너 행을 만든다(공연마다의 파트너는 DB에서 읽는다) */
async function planDemoImages({ seed, productionIds, actorId, now }) {
  const ids = Object.values(productionIds).filter(Boolean);
  const promoterRows = ids.length
    ? await psql('peaket_demo_core', `select id, promoter_id from production where id in (${ids.map((id) => `${sqlLiteral(id)}::uuid`).join(', ')})`)
    : [];
  const promoterByProduction = new Map(
    promoterRows.map((line) => {
      const [id, promoterId] = line.split('|');
      return [id, promoterId];
    }),
  );
  const promoterIds = Object.fromEntries(seed.productions.map((p) => [p.key, promoterByProduction.get(productionIds[p.key])]));
  return demoImageSeedRows({ seed, productionIds, promoterIds, actorId, now });
}

/** core DB 표의 행 수 */
const countCoreRows = async (table) => Number((await psql('peaket_demo_core', `select count(*) from ${table}`))[0] ?? 0);

/**
 * 로컬 demo 공연 이미지를 DB에 넣고 늘어난 수를 돌려준다(로컬 데모 전용 예외, 공개 API가 아닌 직접 SQL). 판매 승인을 요청하기 전에 부른다.
 * 이미지는 `apps/web/public`의 파생본 파일과 같은 고정 ID를 쓴다. 같은 시드를 다시 적용해도 행 ID가 같아 늘지 않는다(멱등).
 */
async function insertDemoProductionImages(plan) {
  const before = await countCoreRows('production_image');
  if (plan.images.length > 0) {
    const values = plan.images
      .map((i) => `(${sqlLiteral(i.id)}::uuid, ${sqlLiteral(i.productionId)}::uuid, ${sqlLiteral(i.promoterId)}::uuid, ${sqlLiteral(i.kind)}, ${sqlLiteral(i.alt)}, ${i.order}, ${i.width}, ${i.height}, ${i.version}, now(), now())`)
      .join(',\n');
    await psql(
      'peaket_demo_core',
      `insert into production_image (id, production_id, promoter_id, kind, alt, display_order, width, height, version, created_at, updated_at)
       values ${values}
       on conflict (id) do update set production_id = excluded.production_id, promoter_id = excluded.promoter_id, kind = excluded.kind, alt = excluded.alt,
         display_order = excluded.display_order, width = excluded.width, height = excluded.height, updated_at = excluded.updated_at`,
    );
  }
  return Math.max(0, (await countCoreRows('production_image')) - before);
}

/**
 * 검색 문서의 포스터 칸을 맞추고 홈 배너를 넣는다(로컬 데모 전용 예외). 늘어난 배너 수를 돌려준다.
 * 검색 문서는 판매 승인 때 생기므로 승인 뒤에 부른다.
 */
async function publishDemoImages(plan) {
  const beforeBanners = await countCoreRows('home_banner');
  const posters = plan.images.filter((i) => i.kind === 'POSTER');
  if (posters.length > 0) {
    const posterValues = posters.map((i) => `(${sqlLiteral(i.productionId)}::uuid, ${sqlLiteral(i.id)}::uuid, ${sqlLiteral(i.alt)})`).join(', ');
    await psql(
      'peaket_demo_core',
      `update search_document as d set poster_image_id = v.poster_image_id, poster_alt = v.poster_alt
       from (values ${posterValues}) as v(production_id, poster_image_id, poster_alt)
       where d.production_id = v.production_id`,
    );
    await psql('peaket_demo_core', 'update search_version set version = version + 1, updated_at = now() where id = 1');
  }

  if (plan.banners.length > 0) {
    const values = plan.banners
      .map((b) => `(${sqlLiteral(b.id)}::uuid, ${sqlLiteral(b.productionId)}::uuid, ${sqlLiteral(b.imageKey)}, ${sqlLiteral(b.alt)}, ${sqlLiteral(b.title)}, null, ${b.sortOrder}, ${sqlLiteral(b.displayFrom)}::timestamptz, ${sqlLiteral(b.displayUntil)}::timestamptz, ${sqlLiteral(b.createdBy)}::uuid, ${sqlLiteral(b.updatedBy)}::uuid, now())`)
      .join(',\n');
    await psql(
      'peaket_demo_core',
      `insert into home_banner (id, production_id, image_key, alt_text, title, subtitle, sort_order, display_from, display_until, created_by, updated_by, updated_at)
       values ${values}
       on conflict (id) do update set production_id = excluded.production_id, image_key = excluded.image_key, alt_text = excluded.alt_text, title = excluded.title,
         subtitle = excluded.subtitle, sort_order = excluded.sort_order, display_from = excluded.display_from, display_until = excluded.display_until,
         updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    );
  }

  return Math.max(0, (await countCoreRows('home_banner')) - beforeBanners);
}

/**
 * 승인 요청을 기다리는 사이 가까워졌거나 지난 오픈 시각을 뒤로 고친다(회차 고치기 API). 오픈이 지난 공연은 승인을 요청할 수 없다(ADR-0507 결정 3).
 * 한 번도 승인되지 않은 공연만 넘긴다: 승인된 공연의 고친 값은 재승인 전까지 공개되지 않는다.
 * 공연끼리의 5분 간격은 이미 승인된 공연과만 견주므로, 아무 공연도 승인하기 전에 모두 고친다.
 * @param {{ events: Array<{ key: string, openAt: string }>, eventIds: Record<string, string>, productionId: string, patchEvent: (eventId: string, version: string, openAt: string) => Promise<{ status: number, json?: any }> }} o events의 openAt은 상대 표기다
 */
async function renewOpens({ events, eventIds, productionId, patchEvent }) {
  const opens = await readEventOpens(productionId);
  for (const e of events) {
    const eventId = eventIds[e.key];
    const current = opens.get(eventId);
    if (!current) continue;
    const openAt = renewedOpenAt(current.openAtMs, e.openAt, new Date());
    if (openAt === null) continue;
    let res = await patchEvent(eventId, current.version, openAt);
    // 앞서 승인된 공연과 5분 안이거나 정비 시간이면 core가 알려 준 가능 시각으로 한 번 더 보낸다
    if (res.status === 409 && res.json?.suggestedOpenAt) res = await patchEvent(eventId, current.version, res.json.suggestedOpenAt);
    if (res.status !== 200) throw new Error(`회차 ${e.key}의 오픈 시각 고치기 → ${res.status}`);
  }
}

/**
 * 부트스트랩 → 기본 시드 적용. 실패는 단계 이름과 함께 던진다.
 * @param {{ seedFile?: string }} [o]
 */
export async function applySeed(o = {}) {
  const seedFile = o.seedFile ?? DEMO_SEED_FILE;
  // 검사와 적용이 같은 시계를 쓴다(상대 표기를 두 번 펼쳐 값이 어긋나지 않게)
  const now = new Date();
  const checked = checkSeed(seedFile, now);
  if (!checked.ok) throw new Error(`시드 검사에 실패했다: ${checked.problems.join('; ')}`);
  const { bootstrap, secrets } = prepareDemoSecrets({ seedFile });
  const rawSeed = readSeed(seedFile);
  const seed = resolveSeedTimes(rawSeed, now);
  const relativeOpenOf = (key) => rawSeed.events.find((e) => e.key === key).openAt;
  const c = contract();
  // core 부트스트랩(첫 promoter)만 슈퍼유저 주소를 쓴다. 실행 파드는 demo-core의 역할 주소만 받는다(RV-03)
  await runBootstrapJob({ name: 'demo-bootstrap-core', image: 'peaket/core-svc:demo', secret: 'demo-bootstrap-core' });
  await runBootstrapJob({ name: 'demo-bootstrap-identity', image: 'peaket/identity-svc:demo', secret: 'demo-identity' });

  // 팬 계정: gRPC CreateSession → 휴대폰 본인확인 → 가입 마무리(이미 마무리했으면 409·422를 넘긴다, ADR-0631)
  const fanSessions = {};
  for (const a of seed.accounts.filter((x) => x.kind === 'fan')) {
    const s = await demoAuth('fan', a.key);
    fanSessions[a.key] = s;
    const post = (path, body) => httpsJson({ host: c.hosts.api, port: c.ports.api, method: 'POST', path, headers: { cookie: cookieHeader(s.cookies), origin: demoOrigins()['www'] }, body });
    const start = await post('/v1/identity/verifications', DEMO_VERIFICATION_START);
    if (start.status !== 201) throw new Error(`팬 ${a.key} 본인확인 시작 → ${start.status}`);
    const { verificationId } = start.json;
    const verified = await post(`/v1/identity/verifications/${verificationId}/result`, demoVerificationResult({ verificationId, person: `demo-${a.key}`, idvSecret: secrets.idvSecret }));
    if (verified.status !== 200 || verified.json?.status !== 'VERIFIED') throw new Error(`팬 ${a.key} 본인확인 확정 → ${verified.status}`);
    const done = await post('/v1/identity/signup-completions', { ageOver14: true, consents: { terms: true, privacy: true, marketing: false }, nickname: a.nickname ?? a.key });
    if (![200, 201, 204, 409, 422].includes(done.status)) throw new Error(`팬 ${a.key} 가입 마무리 → ${done.status}`);
  }

  // 파트너·관제 관리자 로그인
  const promoterId = bootstrap.promoters[0]?.id ?? null;
  const partner = await demoAuth('admin', 'stella-admin');
  const partnerHeaders = { cookie: cookieHeader(partner.cookies), origin: demoOrigins().partner, 'sec-fetch-site': 'same-origin' };
  const ops = await demoAuth('admin', 'sujin');
  const opsHeaders = { cookie: cookieHeader(ops.cookies), origin: demoOrigins().console, 'sec-fetch-site': 'same-origin' };
  // 0033의 첫 계약 백필은 마이그레이션 때 이미 있던 promoter만 채운다. 시드는 그 뒤에 promoter를 만들므로
  // 관제 파트너 상세(GET /v1/ops/promoters/{id})가 계약 없음(404)이 되지 않게 첫 계약을 함께 만든다.
  if (promoterId) {
    await psql(
      'peaket_demo_core',
      `insert into promoter_contract (id, promoter_id, commission_rate_bp, guarantee_rate_bp, guarantee_kind, valid_during, approval_id, created_at)
       select gen_random_uuid(), ${sqlLiteral(promoterId)}::uuid, 1000, 1000, 'DEPOSIT', tstzrange(now(), null, '[)'), null, now()
       where not exists (select 1 from promoter_contract where promoter_id = ${sqlLiteral(promoterId)}::uuid)`,
    );
  }

  const counts = { productions: 0, events: 0, seatMaps: 0, purchaseSeatMaps: 0, staff: 0, devices: 0, images: 0, banners: 0 };
  const places = await ensurePlaces(seed, promoterId);
  const known = new Map((await readProductions(promoterId)).map((p) => [p.title, p]));
  const eventIds = {};
  for (const prod of seed.productions) {
    const events = seed.events.filter((e) => e.productionKey === prod.key);
    let row = known.get(prod.title);
    if (!row) {
      const created = await api({
        host: c.hosts['partner-api'],
        port: c.ports['partner-api'],
        method: 'POST',
        path: '/v1/partner/productions',
        headers: { ...partnerHeaders, 'idempotency-key': demoUuid(`create-production:${prod.key}`) },
        body: {
          title: prod.title,
          genre: prod.genre,
          ageRating: prod.ageRating,
          runningMinutes: prod.runningMinutes,
          placeId: places.get(prod.placeName),
          artists: [],
          aliases: prod.aliases ?? [],
          // 판매 승인 요청에 있어야 한다(ADR-0696)
          kopisFields: { producer: seed.promoters[0].legalName },
          events: events.map((e) => ({
            // 앞의 부트스트랩이 몇 분 걸릴 수 있어 오픈은 등록하는 지금을 기준으로 펼친다(지난 오픈은 등록되지 않는다)
            openAt: seedTime(relativeOpenOf(e.key), new Date()).toISOString(),
            startsAt: e.startAt,
            endsAt: e.endAt,
            entryOpensAt: e.entryOpensAt,
            lobbyMinutes: e.lobbyMinutes ?? 10,
            perPersonLimit: e.perPersonLimit ?? 4,
            seatAssignment: e.seatAssignment ?? 'PICK',
            reentryAllowed: e.reentryAllowed ?? false,
          })),
        },
      });
      counts.productions += 1;
      counts.events += created.eventIds.length;
      events.forEach((e, i) => (eventIds[e.key] = created.eventIds[i]));
      known.set(prod.title, { id: created.productionId, title: prod.title, saleReview: 'DRAFT' });
    } else {
      const rows = await readEvents(row.id);
      for (const [key, id] of matchSeedEvents(events, rows)) eventIds[key] = id;
    }
  }

  // 좌석맵: 아직 배치본이 없는 공연에만 한 번 PUT한다(같은 공연의 회차는 같은 배치본, ADR-0093).
  // 두 번째 적용에서는 venue가 이미 있어 다시 쓰지 않는다. 중간에 실패해 다시 돌아도 빠진 공연만 채운다.
  // core가 저장하며 좌석 ID를 새로 매기므로, 방금 저장했거나 이미 있는 배치본을 GET해 실제 좌석 ID·판 번호를 받아 둔다
  const productionLayouts = new Map();
  for (const prod of seed.productions) {
    const productionId = known.get(prod.title)?.id;
    if (!productionId) continue;
    const map = seed.seatMaps.find((m) => seed.events.find((e) => e.key === m.eventKey)?.productionKey === prod.key);
    if (!map) continue;
    if (await hasLayout(productionId)) {
      const saved = await api({
        host: c.hosts['partner-api'],
        port: c.ports['partner-api'],
        method: 'GET',
        path: `/v1/partner/productions/${productionId}/seatmap`,
        headers: partnerHeaders,
      });
      productionLayouts.set(prod.key, saved);
      continue;
    }
    const layout = expandSeatMap(seed, map);
    const prices = seed.events.find((e) => e.key === map.eventKey)?.prices ?? {};
    // 좌석 등급(구역 tierId)은 모두 가격 등급에 있어야 한다. 회차 가격에 없는 등급은 그 회차의 가장 싼 값으로 채운다
    const cheapest = Math.min(...Object.values(prices).map(Number));
    const gradePrices = [...new Set(layout.sections.map((s) => s.tierId).filter(Boolean))].map((tierId) => ({ tierId, name: tierId, price: Number(prices[tierId] ?? cheapest) }));
    const saved = await api({
      host: c.hosts['partner-api'],
      port: c.ports['partner-api'],
      method: 'PUT',
      path: `/v1/partner/productions/${productionId}/seatmap`,
      headers: { ...partnerHeaders, 'if-match': '"0"' },
      body: {
        layoutVersion: 0,
        canvas: layout.canvas,
        priceTiers: gradePrices,
        sections: layout.sections,
      },
    });
    productionLayouts.set(prod.key, saved);
    counts.seatMaps += 1;
  }

  // purchase-svc는 자기 파드의 PEAKET_SEATMAP_DIR(/tmp/seatmaps)에서 회차 판 파일({eventId}.json)을 읽는다.
  // core의 /var/peaket/public과 다른 자리라 시드가 채우지 않으면 승인 뒤 core의 sale-open이
  // 409 sale-not-publishable(sale_open_no_layout)로 닫혀 기기 배치·회차 판매 설정이 503/404로 멈춘다.
  // 로컬 데모 전용 예외다(운영은 회차 설정을 core에서 받는 LCH-080 길이 판 파일을 정한다)
  const seatMapTargets = seed.seatMaps.map((m) => ({ eventKey: m.eventKey, eventId: eventIds[m.eventKey] })).filter((t) => t.eventId);
  const layoutsByEventKey = {};
  for (const prod of seed.productions) {
    const view = productionLayouts.get(prod.key);
    if (!view) continue;
    for (const e of seed.events) if (e.productionKey === prod.key) layoutsByEventKey[e.key] = view;
  }
  counts.purchaseSeatMaps = syncPurchaseSeatMaps(seed, seatMapTargets, writePurchaseSeatMap, layoutsByEventKey);

  // 스태프 배정(파트너 초대 API가 없어 직접 SQL, 로컬 데모 전용 예외).
  // 스태프는 팬과 분리된 전용 계정(kind='staff')을 먼저 CreateSession으로 만들고 본인확인을 채운 뒤 새 초대를 수락한 상태로 배정한다
  const staffEmails = [...new Set(seed.staff.map((s) => seed.accounts.find((a) => a.key === s.accountKey)?.email).filter(Boolean))];
  for (const email of staffEmails) {
    const acc = seed.accounts.find((a) => a.kind === 'staff' && a.email === email);
    if (!acc) throw new Error(`스태프 전용 계정(${email})이 시드에 없다`);
    await demoAuth('staff', acc.key);
  }
  const accountIds = await readAccountIds(staffEmails, 'staff');
  for (const email of staffEmails) {
    const accountId = accountIds.get(email);
    if (accountId) await markStaffVerified(accountId, email);
  }
  const invitedBy = demoUuid('admin:sujin');
  for (const s of seed.staff) {
    const eventId = eventIds[s.eventKey];
    if (!eventId) continue;
    const acc = seed.accounts.find((a) => a.key === s.accountKey);
    if (!acc || acc.kind !== 'staff') throw new Error(`스태프 ${s.key}는 스태프 전용 계정(${s.accountKey})을 가리켜야 한다`);
    const accountId = accountIds.get(acc.email);
    if (!accountId) throw new Error(`스태프 ${s.key}의 계정을 identity DB에서 찾지 못했다`);
    counts.staff += await insertStaffAssignment({ eventId, accountId, role: s.role, promoterId, invitedBy });
  }

  // 판매 승인: 공연마다 파트너 판매 심사 제출(BAT-616) → 관제 승인. 이미 승인된 공연은 건너뛴다.
  // 기기 배치는 core의 회차 판매 설정(sale-config)을 읽으므로 승인 뒤에 한다
  const promoter = seed.promoters[0];
  // pg-simulator의 포트원 예금주 조회는 제어 API로 미리 등록한 이름만 돌려준다. 등록하지 않으면
  // 판매 심사 제출이 422 payout-account-holder-mismatch로 막힌다(2026-12-01 데모에서 확인)
  await registerPayoutHolder('88', '000000000000', promoter.legalName);
  const productionIds = Object.fromEntries(seed.productions.map((p) => [p.key, known.get(p.title)?.id]).filter(([, id]) => id));
  const adminIds = await readAccountIds(['sujin@peaket.test']);
  const opsActorId = adminIds.get('sujin@peaket.test') ?? demoUuid('admin:sujin');
  // 판매 승인 요청에는 포스터와 상세 이미지가 있어야 한다(ADR-0507 결정 4)
  const imagePlan = await planDemoImages({ seed, productionIds, actorId: opsActorId, now });
  counts.images = await insertDemoProductionImages(imagePlan);
  const reviewRows = new Map((await readProductions(promoterId)).map((p) => [p.id, p]));
  for (const prod of seed.productions) {
    const productionId = productionIds[prod.key];
    if (!productionId || reviewRows.get(productionId)?.approvedBefore) continue;
    await renewOpens({
      events: rawSeed.events.filter((e) => e.productionKey === prod.key),
      eventIds,
      productionId,
      patchEvent: (eventId, version, openAt) =>
        httpsJson({
          host: c.hosts['partner-api'],
          port: c.ports['partner-api'],
          method: 'PATCH',
          path: `/v1/partner/events/${eventId}`,
          headers: { ...partnerHeaders, 'if-match': `"${version}"` },
          body: { openAt },
        }),
    });
  }
  for (const prod of seed.productions) {
    const row = known.get(prod.title);
    if (!row) continue;
    const productionId = row.id;
    if (reviewRows.get(productionId)?.saleReview === 'APPROVED') continue;
    const submitted = await httpsJson({
      host: c.hosts['partner-api'],
      port: c.ports['partner-api'],
      method: 'POST',
      path: `/v1/partner/productions/${productionId}/sale-review`,
      headers: { ...partnerHeaders, 'idempotency-key': randomUUID() },
      body: {
        seller: { legalName: promoter.legalName, representative: '예시 대표', address: '서울특별시 예시구 예시로 1', phone: '02-0000-0000', email: 'stella@example.test', businessRegNo: '000-00-00000', mailOrderReportNo: '제0000-예시호' },
        // bankCode는 두 자리 은행 코드 표(REFUND_BANK_CODES) 안의 값이어야 한다. '000'은 표 밖이라 core-svc가 400으로 막았다.
        payoutAccount: { bankCode: '88', accountNumber: '000000000000', holderName: promoter.legalName },
        accessibleSeating: { confirmed: true },
      },
    });
    if (submitted.status === 404) {
      // BAT-616(파트너 판매 심사 제출)이 아직 develop에 없을 때만 도는 로컬 데모 예외다.
      // 공개 경로가 생기면 이 갈래는 쓰이지 않는다(계획 '고침' 절). 감사 기록·판매자 사본은 남지 않는다(한계)
      console.error(`알림: ${productionId} 판매 심사 제출 경로가 없다(BAT-616 미병합). 로컬 데모 예외로 sale_review만 SUBMITTED로 바꾼다`);
      await psql('peaket_demo_core', `update production set sale_review = 'SUBMITTED' where id = ${sqlLiteral(productionId)} and sale_review in ('DRAFT', 'REJECTED')`);
    } else if (![200, 202, 409].includes(submitted.status)) {
      throw new Error(`판매 심사 제출 ${productionId} → ${submitted.status}(BAT-616 파트너 판매 심사 경로가 필요하다)`);
    }
    const scale = seed.events.filter((e) => e.productionKey === prod.key).map((e) => ({ eventId: eventIds[e.key], scale: 'SMALL' })).filter((x) => x.eventId);
    if (scale.length) {
      await api({
        host: c.hosts['ops-api'],
        port: c.ports['ops-api'],
        method: 'POST',
        path: `/v1/ops/sale-reviews/${productionId}/approvals`,
        headers: opsHeaders,
        body: { scales: scale, placeId: places.get(prod.placeName) },
      });
    }
  }

  // 검색 문서의 포스터 칸과 홈 배너. 판매 승인 뒤 search_document가 생긴 다음에 넣는다.
  counts.banners = await publishDemoImages(imagePlan);

  // 기기(관제) → 배치(파트너)
  const devices = await api({ host: c.hosts['ops-api'], port: c.ports['ops-api'], method: 'GET', path: '/v1/ops/scanner-devices', headers: opsHeaders });
  const deviceByName = new Map((devices.items ?? devices.devices ?? []).map((d) => [d.name, d.deviceId ?? d.id]));
  for (const s of seed.staff) {
    const eventId = eventIds[s.eventKey];
    if (!eventId) continue;
    for (const d of s.devices ?? []) {
      let deviceId = deviceByName.get(d.name);
      if (!deviceId) {
        const created = await api({ host: c.hosts['ops-api'], port: c.ports['ops-api'], method: 'POST', path: '/v1/ops/scanner-devices', headers: opsHeaders, body: { name: d.name, promoterId } });
        deviceId = created.deviceId ?? created.id;
        deviceByName.set(d.name, deviceId);
        counts.devices += 1;
      }
      // If-Match는 새 배치에 "0"이다. 이미 배치된 기기면 412(판이 다름)를 받는데, 데모 시드는 배치를 바꾸지 않으므로 넘긴다
      const placed = await httpsJson({
        host: c.hosts['partner-api'],
        port: c.ports['partner-api'],
        method: 'PUT',
        path: `/v1/partner/events/${eventId}/device-placements/${deviceId}`,
        headers: { ...partnerHeaders, 'if-match': '"0"' },
        body: { gateZone: d.booth, mode: 'IN' },
      });
      if (![200, 412].includes(placed.status)) throw new Error(`기기 배치 ${d.name} → ${placed.status}`);
    }
  }

  const total = {
    accounts: seed.accounts.length,
    passkeys: (seed.adminPasskeys ?? []).length,
    promoters: (seed.promoters ?? []).length,
    productions: seed.productions.length,
    events: seed.events.length,
    seatMaps: seed.seatMaps.length,
    staff: seed.staff.length,
    devices: seed.staff.reduce((n, s) => n + (s.devices ?? []).length, 0),
  };
  return { ok: true, counts, total, eventIds: Object.keys(eventIds).length, fanSessions: Object.keys(fanSessions).length, seed: seedFile.replaceAll('\\', '/') };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const json = argv.includes('--json');
  const apply = argv.includes('--apply');
  const check = argv.includes('--check') || !apply;
  const unknown = argv.filter((a) => !['--check', '--apply', '--json'].includes(a));
  if (unknown.length) {
    console.error(`demo-seed의 모르는 인자: ${unknown.join(', ')}(쓰는 법: --check|--apply [--json])`);
    process.exit(2);
  }
  if (check) {
    const result = checkSeed();
    if (json) console.log(JSON.stringify(result, null, 2));
    else if (result.ok) console.log(`시드가 맞다: ${JSON.stringify(result.counts)}`);
    else console.error(result.problems.join('\n'));
    if (!result.ok) process.exit(1);
    if (!apply) process.exit(0);
  }
  try {
    const result = await applySeed();
    console.log(json ? JSON.stringify(result, null, 2) : `시드를 적용했다: ${JSON.stringify(result.counts)}`);
    process.exit(0);
  } catch (e) {
    console.error(`시드 적용 실패: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }
}
