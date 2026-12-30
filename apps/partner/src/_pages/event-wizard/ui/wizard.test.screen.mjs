// 공연 등록·등록 정보 고치기의 실제 화면을 열고 누르는 시험 도우미(시험 전용, 계획 FEAT-partner-wizard-input-2026-12-22 §5).
// 화면은 공용 실행부(shared/lib/render.test.harness.mjs)로 열고, 여기에는 이 두 화면에만 필요한 것을 둔다.
// 바꾸는 경계: 네트워크, 브라우저 전역, 카카오 검색 스크립트, 그림 디코딩(createImageBitmap), 설명 편집기와 좌석맵 캔버스(진짜 DOM이 있어야 도는 외부 부품).
// 이름이 *.test.mjs로 끝나지 않아 node --test가 시험 파일로 돌리지 않는다.
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { QueryClientProvider } from '@tanstack/react-query';
import { createElement } from 'react';
import { openDraftDb } from '../../../features/partner-draft/lib/draft-db.ts';
import { flat, isOff, nameOf, ok, open, serverOf, status, textOf } from '../../../shared/lib/render.test.harness.mjs';

/** 진짜 DOM·캔버스가 있어야 도는 바깥 부품 → 이 시험에서 쓰는 빈 부품 */
const STUBS = {
  '@/features/rich-text/LexicalEditor': 'data:text/javascript,export default () => null',
  '@/features/seatmap-canvas': 'data:text/javascript,export const ORDER_COLORS = []; export const mountSeatmapCanvas = () => ({ destroy() {}, fit() {}, zoomBy() {} })',
};
register(
  `data:text/javascript,${encodeURIComponent(`const STUBS = ${JSON.stringify(STUBS)}; export const resolve = (s, c, n) => (STUBS[s] ? { url: STUBS[s], format: 'module', shortCircuit: true } : n(s, c));`)}`,
);

export const ID = '3f0c5a52-7b1e-4c39-9d57-0a6f1f3f2b11';
export const NEW_PATH = '/events/new';
export const EDIT_PATH = `/events/${ID}/edit`;
const SESSION = 'GET /v1/partner/auth/sessions/me';
export const ACCOUNT_KEY = 'A'.repeat(22);
const DRAFT_ID = 'draft-1';
const TAB_DRAFT = 'peaket.partner.draft-session';
const PRODUCTION = `/v1/partner/productions/${ID}`;
export const CREATE = 'POST /v1/partner/productions';
export const IMAGES = `POST ${PRODUCTION}/images`;
export const SAVE = `PATCH ${PRODUCTION}`;
export const DETAIL = `GET ${PRODUCTION}`;
export const ARTISTS = 'GET /v1/partner/artists';
export const SAVE_ROUND = (eventId) => `PATCH /v1/partner/events/${eventId}`;

/* ---------- 열기 ---------- */

/** 시험마다 연 화면들. 한 시험이 화면을 잇달아 열면 앞 화면을 떠나고, 끝나면 연 차례를 거꾸로 되돌린다(전역이 앞 화면 것으로 남지 않게) */
const opened = new WeakMap();
async function turn(t) {
  let mine = opened.get(t);
  if (!mine) {
    mine = { undo: [], last: null };
    opened.set(t, mine);
    t.after(async () => {
      for (const fn of mine.undo.reverse()) await fn();
    });
  }
  await mine.last?.leave();
  return mine;
}

/**
 * 화면 하나를 연다. from은 이 문서를 처음 연 주소(이동 기록)이고, s.reloads가 문서를 다시 연 횟수다.
 * 기본은 이 화면에서 시작한 문서라 다시 열 일이 없다
 */
export async function openWizard(t, { pathname, props, routes = {}, from = pathname, search = '', storage = {}, tab = {}, module = '_pages/event-wizard/ui/EventWizardPage.tsx', name = 'EventWizardPage' }) {
  const mine = await turn(t);
  let reloads = 0;
  const before = Object.getOwnPropertyDescriptor(globalThis, 'createImageBitmap');
  const styleBefore = Object.getOwnPropertyDescriptor(globalThis, 'getComputedStyle');
  const s = await open({ after: (fn) => void mine.undo.push(fn) }, {
    pathname,
    search,
    storage,
    tab,
    server: serverOf({ [SESSION]: ok({ displayName: '한하늘', emailMasked: 'ha***@haeoreum.example', role: 'partner_admin', accountKey: ACCOUNT_KEY }), 'GET /v1/partner/seller-profile': status(503), ...routes }),
    screen: async (load) => {
      window.location.reload = () => void (reloads += 1);
      window.performance.getEntriesByType = (type) => (type === 'navigation' ? [{ name: `https://partner.peaket.example${from}` }] : []);
      Object.assign(document.documentElement.style, { setProperty() {}, removeProperty() {} });
      globalThis.getComputedStyle = () => ({ top: 'auto', bottom: 'auto' });
      globalThis.createImageBitmap = async (file) => {
        const head = new DataView(await file.slice(0, 24).arrayBuffer());
        return { width: head.getUint32(16), height: head.getUint32(20), close() {} };
      };
      const { partnerQueryClient } = await load('shared/api/query-client.ts');
      const { PartnerAccountProvider } = await load('entities/partner-session/account-context.tsx');
      return createElement(QueryClientProvider, { client: partnerQueryClient() }, createElement(PartnerAccountProvider, null, createElement((await load(module))[name], props)));
    },
  });
  mine.last = s;
  mine.undo.push(() => {
    for (const [k, d] of [['createImageBitmap', before], ['getComputedStyle', styleBefore]]) if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k];
  });
  return Object.defineProperty(s, 'reloads', { get: () => reloads });
}

/** 1단계를 다 채운 임시저장 값. 회차 시각은 아직 비어 있다 */
export const draftOf = (o = {}) => ({
  title: '겨울 콘서트', genre: '콘서트', youthHarmful: 'NO', ageRating: '만 7세 이상', runningMinutes: '120', place: { kind: 'picked', id: 'pl1', name: '피켓홀' }, artists: [{ artistId: 'a1', name: '가수' }], aliases: [],
  producer: '피켓 기획', notice: '', description: null, images: [], rounds: [roundOf()], queueOrder: 'HYBRID', seatAssignment: 'PICK', perPersonLimit: 4, virtualAccountAllowed: true, ...o,
});
export const roundOf = (o = {}) => ({ key: 'r1', openAt: '', lobbyMinutes: 10, entryOpensAt: '', startsAt: '', endsAt: '', reentryAllowed: false, ...o });

/** 이 브라우저의 초안 저장소. 화면과 같은 IndexedDB를 본다 */
export const draftDb = openDraftDb();
export const recordOf = (draft, o = {}) => ({ accountKey: ACCOUNT_KEY, draftId: DRAFT_ID, key: `${o.accountKey ?? ACCOUNT_KEY}/${o.draftId ?? DRAFT_ID}`, wizard: { v: 1, draft }, savedAt: Date.now(), ...o });
export async function emptyDraftDb() {
  await draftDb.removeSavedBefore(Infinity);
}

/** 새 공연 등록. draft를 주면 이 탭이 그 초안을 쓰다가 새로고침한 것으로 연다 */
export async function openNew(t, { draft, ...o } = {}) {
  // 앞 화면이 떠나며 쓰는 마지막 내용이 새로 넣는 초안을 덮지 않게 먼저 떠난다
  await turn(t);
  await new Promise((resolve) => setTimeout(resolve, 20));
  await emptyDraftDb();
  if (draft) await draftDb.put(recordOf(draft));
  const s = await openWizard(t, { pathname: NEW_PATH, props: { mode: 'new', path: NEW_PATH, searchParams: {} }, tab: draft ? { [TAB_DRAFT]: DRAFT_ID } : {}, ...o });
  await s.until(() => s.all((n) => n.id === 'w-title').length === 1, '등록 화면의 1단계');
  return s;
}

/** 서버 값(UTC). 한국 시각으로 오픈 2099-12-10 20:00, 공연 12-24 19:00~21:00, 입장 18:00 */
export const eventOf = (n = 1, o = {}) => ({
  eventId: `3f0c5a52-7b1e-4c39-9d57-0a6f1f3f2c1${n}`, version: 7, pending: false, openAt: '2099-12-10T11:00:00.000Z', lobbyMinutes: 10, entryOpensAt: '2099-12-24T09:00:00.000Z', startsAt: '2099-12-24T10:00:00.000Z',
  endsAt: '2099-12-24T12:00:00.000Z', reentryAllowed: false, lobbyShuffle: true, openBatch: true, seatAssignment: 'PICK', perPersonLimit: 4, virtualAccountAllowed: true, pendingChange: null, status: 'SCHEDULED', saleStatus: null, soldPercent: null, entryClosedAt: null, ...o,
});
export const imageOf = (kind, order, alt = `${kind} ${order}`) => ({ imageId: `${kind}-${order}`, kind, alt, order, width: 1200, height: 1600, version: 1, url: `https://img.peaket.example/${kind}-${order}`, derivatives: {} });
export const detailOf = (o = {}) => ({
  productionId: ID, version: 3, title: '서버 제목', genre: '콘서트', ageRating: '만 7세 이상', runningMinutes: 120, place: { placeId: 'pl1', name: '피켓홀' }, requestedPlace: null, artists: [{ artistId: 'a1', name: '가수' }], aliases: [], description: null, kopisFields: { producer: '피켓 기획', notice: null },
  saleReview: 'DRAFT', hasApprovalHistory: false, saleApprovedAt: null, rejectionReason: null, suspensionReasonCode: null, hasPendingRevision: false, pendingRevisionFields: [], progressStage: 'REGISTRATION', images: [], events: [eventOf()], ...o,
});

/** 등록 정보 고치기. s.db.detail이 서버에 있는 값이고 읽을 때마다 그것을 준다. 등록 정보 저장은 500으로 답해 보낸 본문만 남긴다 */
export async function openEdit(t, { detail, routes = {}, ...o } = {}) {
  const db = { detail: detailOf(detail) };
  const read = () => new Response(JSON.stringify(db.detail), { status: 200, headers: { 'content-type': 'application/json', etag: `"${db.detail.version}"` } });
  const s = await openWizard(t, { pathname: EDIT_PATH, props: { mode: 'edit', eventId: ID, path: EDIT_PATH, searchParams: {} }, routes: { [DETAIL]: read, [SAVE]: status(500), ...(typeof routes === 'function' ? routes(db) : routes) }, ...o });
  s.db = db;
  return s;
}

/* ---------- 찾기와 누르기 ---------- */

export const byId = (s, id) => {
  const [found] = s.all((n) => n.id === id);
  assert.ok(found, `#${id} 칸이 없다`);
  return found;
};
export const valueOf = (s, id) => byId(s, id).value;
export const type = (s, id, value) => s.change(byId(s, id), value);
export const buttonsIn = (box, name) => flat(box).filter((n) => n.tag === 'button' && (name instanceof RegExp ? name.test(nameOf(n)) : nameOf(n) === name));
export function buttonIn(box, name) {
  const found = buttonsIn(box, name);
  assert.equal(found.length, 1, `[${name}] 버튼이 하나가 아니다(${found.length}개): ${flat(box).filter((n) => n.tag === 'button').map(nameOf).join(' | ')}`);
  return found[0];
}
export const press = (s, name) => s.click(buttonIn(s.tree(), name));
/** 이 칸에서 가장 가까운 그 이름의 버튼(같은 이름의 버튼이 다른 칸에도 있을 때) */
export function buttonNear(s, id, name) {
  for (let n = byId(s, id).parent; n; n = n.parent) if (buttonsIn(n, name).length > 0) return buttonIn(n, name);
  return assert.fail(`#${id} 곁에 [${name}] 버튼이 없다`);
}

/** 이름이 name으로 시작하는 role="group". 이름은 aria-label이나 aria-labelledby가 가리키는 글이다 */
export function groups(s, name) {
  const labelOf = (n) => n.getAttribute('aria-label') ?? (n.getAttribute('aria-labelledby') ?? '').split(/\s+/).flatMap((id) => s.all((x) => x.id === id).map(textOf)).join(' ');
  return s.all((n) => n.getAttribute('role') === 'group' && labelOf(n).trim().startsWith(name));
}
export function group(s, name) {
  const found = groups(s, name);
  assert.equal(found.length, 1, `이름이 '${name}'인 묶음이 하나가 아니다(${found.length}개)`);
  return found[0];
}

/** 칸에서 키를 누른다. 공용 실행부의 key()에는 한글 조합 표시(nativeEvent.isComposing)가 없어 따로 둔다 */
export async function key(s, id, name, { composing = false } = {}) {
  const node = byId(s, id);
  let stopped = false;
  const event = { type: 'keydown', key: name, keyCode: composing ? 229 : name === 'Enter' ? 13 : 0, nativeEvent: { isComposing: composing }, target: node, defaultPrevented: false, preventDefault: () => void (event.defaultPrevented = true), stopPropagation: () => void (stopped = true) };
  for (let n = node; n && !stopped; n = n.parent) {
    event.currentTarget = n;
    n.props.onKeyDown?.(event);
  }
  await s.settle();
}

/** 이 브라우저에 임시저장된 값. [임시저장]을 눌러 지금 값을 적게 한다 */
export async function savedDraft(s) {
  await press(s, '임시저장');
  // 쓰기는 눌러서 시작하고 저장소가 끝낸다. 화면이 '저장됨'이라고 할 때의 값을 읽는다
  await s.settle();
  const [record] = await draftDb.list(ACCOUNT_KEY);
  assert.ok(record, '이 브라우저에 저장된 초안이 없다');
  return record.wizard.draft;
}

/** 보낸 요청의 본문들 */
export const sent = (s, route) => {
  const [method, path] = route.split(' ');
  return s.server.calls.filter((c) => c.method === method && c.path === path);
};
export const bodies = (s, route) => sent(s, route).map((c) => JSON.parse(c.body));

const PLACE = { id: 'pl1', name: '피켓홀' };
const FIRST_ARTIST = { artistId: 'a1', name: '가수' };
/**
 * 등록과 고치기 두 화면. open의 place·artists는 처음 값이고, saved()는 지금 저장할 값이다(등록은 임시저장, 고치기는 PATCH 본문).
 * 고치기는 바뀐 칸만 보내므로 공연명을 바꾼 뒤 저장한다. 보내지 않은 칸은 undefined다
 */
export const BOTH = [
  {
    name: '등록',
    ids: { title: 'w-title', place: 'w-venue', artists: 'w-artist', running: 'w-run' },
    open: (t, { place = PLACE, artists = [FIRST_ARTIST], ...o } = {}) => openNew(t, { draft: draftOf({ artists, place: place && { kind: 'picked', ...place } }), ...o }),
    async saved(s) {
      const d = await savedDraft(s);
      return { title: d.title, ageRating: d.ageRating, newPlace: d.place?.kind === 'new' ? { name: d.place.name, address: d.place.address } : undefined, artists: d.artists.map(sentArtist), runningMinutes: d.runningMinutes === '' ? null : Number(d.runningMinutes) };
    },
  },
  {
    name: '고치기',
    ids: { title: 'e-title', place: 'e-place', artists: 'e-artists', running: 'e-runningMinutes' },
    open: (t, { place = PLACE, artists = [FIRST_ARTIST], ...o } = {}) => openEdit(t, { detail: { place: place && { placeId: place.id, name: place.name }, artists: artists.map((a) => ({ artistId: null, ...a })) }, ...o }),
    async saved(s) {
      const before = sent(s, SAVE).length;
      if (valueOf(s, 'e-title') === '서버 제목') await type(s, 'e-title', '고친 제목');
      await press(s, '저장');
      const all = bodies(s, SAVE);
      assert.equal(all.length, before + 1, `저장을 보내지 않았다: ${s.alerts()}`);
      return { ...all.at(-1), artists: all.at(-1).artists ?? s.db.detail.artists.map(sentArtist) };
    },
  },
];
/** 요청 본문의 아티스트: 등록된 아티스트는 ID만, 직접 적은 것은 이름만 */
const sentArtist = (a) => (a.artistId ? { artistId: a.artistId } : { name: a.name });

/** 시각 칸들을 함께 담은 가장 가까운 상자가 줄을 바꾸고, 칸마다 최소 너비가 있다 */
export function sameWidthRule(s, ids) {
  const cells = ids.map((id) => byId(s, id));
  const look = (n) => `${n.getAttribute('class') ?? ''} ${Object.entries(n.props.style ?? {}).map(([k, v]) => `${k}:${v}`).join(';')}`;
  let box = cells[0].parent;
  while (!cells.every((c) => box.contains(c))) box = box.parent;
  assert.doesNotMatch(look(box), /grid-cols-\d|gridTemplateColumns:(?!repeat\(auto-)/, '열 수를 못 박은 격자다');
  assert.match(look(box), /\b(flex-wrap|wrap)\b|flexWrap:wrap|auto-(fit|fill)/, '줄을 바꾸지 않는다');
  const minOf = (n) => Number(/(?:min-w-\[|minWidth:(?:min\()?|minmax\((?:min\()?|basis-\[)(?:100%,\s*)?(\d+)(?:px)?/.exec(look(n))?.[1] ?? 0);
  for (const c of cells) {
    const widths = [minOf(box)];
    for (let n = c; n !== box; n = n.parent) widths.push(minOf(n));
    assert.ok(Math.max(...widths) >= 260, `#${c.id}의 최소 너비 선언: ${Math.max(...widths)}px`);
  }
}

/* ---------- 이미지 ---------- */

/** 앞부분에 이 크기를 적은 PNG 파일 */
export function png(name, width, height) {
  const head = new DataView(new ArrayBuffer(33));
  [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52].forEach((b, i) => head.setUint8(i, b));
  head.setUint32(16, width);
  head.setUint32(20, height);
  return new File([head.buffer], name, { type: 'image/png' });
}
/** 이미지 칸('포스터'·'상세 이미지')의 [파일 선택]으로 고른다. 고르기가 잠겼으면 실패한다 */
export async function pick(s, slot, ...files) {
  const box = group(s, slot);
  assert.ok(!isOff(buttonIn(box, '파일 선택')), `'${slot}' 고르기가 잠겼다`);
  const input = flat(box).find((n) => n.tag === 'input' && n.getAttribute('type') === 'file');
  const at = { files, value: 'x' };
  input.props.onChange({ target: at, currentTarget: at });
  await s.settle();
}
/** 그 이미지 칸에서 이 파일의 줄 */
export function rowOf(s, slot, fileName) {
  const found = flat(group(s, slot)).filter((n) => n.tag === 'li' && textOf(n).includes(fileName));
  assert.equal(found.length, 1, `'${slot}' 칸에 ${fileName} 줄이 하나가 아니다(${found.length}개)`);
  return found[0];
}
export const hasRow = (s, slot, fileName) => flat(group(s, slot)).some((n) => n.tag === 'li' && textOf(n).includes(fileName));
export const describe = (s, slot, fileName, alt) => s.change(flat(rowOf(s, slot, fileName)).find((n) => n.tag === 'input' && n.getAttribute('type') === 'text'), alt);
/** 올린 요청의 [파일 이름, 종류, 순서, 대체 텍스트] */
export const uploads = (s) => Promise.all(sent(s, IMAGES).map(readUpload));
export async function readUpload(call) {
  const form = await new Response(call.body, { headers: { 'content-type': call.headers['content-type'] } }).formData();
  const order = form.get('order');
  return { file: form.get('file').name, kind: form.get('kind'), order: order === null ? null : Number(order), alt: form.get('alt') };
}

/* ---------- 카카오 우편번호 검색 ---------- */

export const POSTCODE_SCRIPT = 'https://t1.kakaocdn.net/mapjsapi/bundle/postcode/prod/postcode.v2.js';
/** 화면이 실은 검색 스크립트들과, 펼친 검색(붙인 자리와 알림 함수) */
export function postcode(s) {
  const embeds = [];
  return {
    embeds,
    scripts: () => s.scripts.filter((x) => x.src === POSTCODE_SCRIPT),
    /** 마지막으로 실은 스크립트를 받았다 */
    async arrive() {
      s.window.kakao = {
        Postcode: class {
          constructor(options) {
            this.options = options;
          }
          embed(el) {
            embeds.push({ el, ...this.options });
          }
          open() {
            assert.fail('새 창을 열면 안 된다(COOP same-origin)');
          }
        },
      };
      this.scripts().at(-1).fire('load');
      await s.settle();
    },
    async fail() {
      this.scripts().at(-1).fire('error');
      await s.settle();
    },
    async choose(roadAddress, zonecode = '06236') {
      embeds.at(-1).oncomplete({ zonecode, address: roadAddress, roadAddress, jibunAddress: '', userSelectedType: 'R' });
      await s.settle();
    },
  };
}
export { flat, isOff, nameOf, ok, status, textOf };
