// 등록 정보 고치기에서 이미지나 회차 시각을 저장해도 저장하지 않은 등록 정보 칸이 남는다(계획 WI-18·WI-19).
// 실제 LiveEditProduction을 부른다. 바꾼 것은 react의 훅(상태·효과를 기억하는 작은 실행부)과 서버 경계인 partner-live뿐이다(콘솔 connected-notice 시험과 같은 방식).
// 자식 부품은 그리지 않고 받은 값과 알림 함수만 본다.
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { test } from 'node:test';

const REACT = `
export * from 'react';
let cells = []; let at = 0; let effects = [];
export const reset = () => { cells = []; };
export const begin = () => { at = 0; effects = []; };
export const flush = () => effects.splice(0).forEach((run) => run());
const changed = (a, b) => !a || !b || a.length !== b.length || a.some((x, i) => !Object.is(x, b[i]));
export const useState = (init) => { const i = at++; const now = cells;
  if (!(i in now)) now[i] = typeof init === 'function' ? init() : init;
  return [now[i], (v) => { now[i] = typeof v === 'function' ? v(now[i]) : v; }]; };
export const useRef = (v) => { const i = at++; return (cells[i] ??= { current: v }); };
export const useMemo = (make, deps) => { const i = at++; if (changed(cells[i]?.deps, deps)) cells[i] = { deps, value: make() }; return cells[i].value; };
export const useCallback = (fn, deps) => useMemo(() => fn, deps);
export const useEffect = (run, deps) => { const i = at++; const now = cells; const old = now[i];
  if (changed(old?.deps, deps)) effects.push(() => { old?.stop?.(); now[i] = { deps, stop: run() }; }); };`;
const API = `
export const getPartnerProductionWithEtag = (...a) => globalThis.testApi.get(...a);
export const updatePartnerProduction = (...a) => globalThis.testApi.save(...a);
export const updatePartnerEvent = () => { throw new Error('부르지 않는다'); };`;
register('./render.test.resolve.mjs', import.meta.url);
register(
  `data:text/javascript,${encodeURIComponent(`
const SOURCE = { 'test:react': ${JSON.stringify(REACT)}, 'test:api': ${JSON.stringify(API)} };
export const resolve = (s, c, n) => {
  const url = s === 'react' && c.parentURL?.includes('/apps/partner/src/') && !c.parentURL.endsWith('.mjs') ? 'test:react' : s === '@/shared/api/partner-live' ? 'test:api' : s in SOURCE ? s : null;
  if (url) return { url, format: 'module', shortCircuit: true };
  return n(s, c.parentURL === 'test:react' ? { ...c, parentURL: ${JSON.stringify(import.meta.url)} } : c);
};
export const load = (u, c, n) => (u in SOURCE ? { format: 'module', source: SOURCE[u], shortCircuit: true } : n(u, c));`)}`,
);
const { reset, begin, flush } = await import('test:react');
const { LiveEditProduction } = await import('./LiveEditProduction.tsx');
// 문서를 처음 연 주소가 이 화면이라 다시 열지 않는다(WI-05)
const PATH = '/events/3f0c5a52-7b1e-4c39-9d57-0a6f1f3f2b11/edit';
globalThis.window = { location: { pathname: PATH, reload: () => assert.fail('문서를 다시 열었다') }, performance: { getEntriesByType: () => [{ name: `https://partner.peaket.example${PATH}` }] }, sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} } };

const image = (kind) => ({ imageId: kind, kind, alt: kind, order: 0, width: 1200, height: 1600, version: 1, url: 'https://img.peaket.example/x', derivatives: {} });
const event = (o = {}) => ({ eventId: 'e1', version: 7, pending: false, openAt: '2026-12-10T11:00:00.000Z', lobbyMinutes: 10, entryOpensAt: '2026-12-24T09:00:00.000Z', startsAt: '2026-12-24T10:00:00.000Z', endsAt: '2026-12-24T12:00:00.000Z', reentryAllowed: false, lobbyShuffle: true, openBatch: true, seatAssignment: 'PICK', perPersonLimit: 4, status: 'SCHEDULED', saleStatus: null, soldPercent: null, entryClosedAt: null, ...o });
const detail = (o = {}) => ({ productionId: PATH.split('/')[2], version: 3, title: '서버 제목', genre: '콘서트', ageRating: '만 7세 이상', runningMinutes: 120, place: { placeId: 'pl1', name: '피켓홀' }, requestedPlace: null, artists: [{ artistId: 'a1', name: '가수' }], aliases: [], saleReview: 'DRAFT', hasApprovalHistory: false, saleApprovedAt: null, rejectionReason: null, suspensionReasonCode: null, hasPendingRevision: false, pendingRevisionFields: [], images: [], events: [event()], ...o });

const flat = (node) => (Array.isArray(node) ? node.flatMap(flat) : node && typeof node === 'object' ? [node, ...flat(node.props?.children)] : []);
/** 화면 하나. 서버 답은 server.detail이고 보낸 저장은 saves에 쌓인다 */
async function open() {
  reset();
  const server = { detail: detail(), saves: [] };
  globalThis.testApi = {
    get: async () => ({ detail: server.detail, etag: `"${server.detail.version}"` }),
    save: async (_id, body, { ifMatch }) => {
      server.saves.push({ body, ifMatch });
      throw { status: 412, type: 'precondition-failed' };
    },
  };
  const draw = () => {
    begin();
    const tree = flat(LiveEditProduction({ productionId: server.detail.productionId }));
    flush();
    return tree;
  };
  const settle = async () => {
    for (let i = 0; i < 5; i += 1) {
      draw();
      await new Promise((r) => setImmediate(r));
    }
  };
  const part = (name) => {
    const found = draw().find((e) => typeof e.type === 'function' && e.type.name === name);
    assert.ok(found, `${name}이(가) 화면에 없다`);
    return found.props;
  };
  await settle();
  return { server, settle, part };
}

for (const [id, name, notify, prop, next] of [
  ['WI-18 ⑨', 'EditImages', 'onUploaded', 'images', { images: [image('POSTER')] }],
  ['WI-19 ⑪', 'EditRoundTimes', 'onSaved', 'events', { events: [event({ version: 8, openAt: '2026-12-11T11:00:00.000Z' })] }],
]) {
  test(`${id} ${name}이(가) 저장하면 그 부분만 새로 읽고 저장하지 않은 등록 정보 칸은 남는다`, async () => {
    const s = await open();
    s.part('EditProductionForm').onUpdate({ title: '고치던 제목' }, 'title');
    s.server.detail = detail(next);
    s.part(name)[notify]();
    // 다시 읽는 동안에도 폼이 사라지지 않는다
    assert.equal(s.part('EditProductionForm').draft.title, '고치던 제목');
    await s.settle();
    assert.deepEqual(s.part(name)[prop], next[prop]);
    const form = s.part('EditProductionForm');
    assert.equal(form.draft.title, '고치던 제목');
    assert.equal(form.changedCount, 1);
  });

  test(`${id}-1 ${name} 저장 사이에 다른 사람이 등록 정보를 고쳤으면, 남은 칸 저장은 처음 읽은 버전으로 보내 말없이 덮지 않는다`, async () => {
    const s = await open();
    s.part('EditProductionForm').onUpdate({ title: '고치던 제목' }, 'title');
    s.server.detail = detail({ ...next, version: 4, title: '다른 사람의 제목' });
    s.part(name)[notify]();
    await s.settle();
    s.part('EditProductionForm').onSave();
    await s.settle();
    assert.deepEqual(s.server.saves, [{ body: { title: '고치던 제목' }, ifMatch: '"3"' }]);
  });
}
