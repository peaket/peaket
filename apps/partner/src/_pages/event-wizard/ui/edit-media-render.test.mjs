// 등록 정보 고치기의 이미지·회차 시각(ADR-0507 결정 4, 계획 WI-18·WI-19)을 서버 그리기로 그려 본다.
// 여기서 볼 수 없는 것(화면 검사 몫): 실제 올리기와 진행 표시, 412 뒤 [다시 불러오기]. 저장하지 않은 칸이 남는지는 edit-keep-draft.test.mjs가 본다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { test } from 'node:test';

register('./render.test.resolve.mjs', import.meta.url);
const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
/** 한 부품이 아직 없어도 다른 부품의 시험은 저마다 실패하게 시험 안에서 읽는다 */
const component = async (name) => (await import(`./live/${name}.tsx`))[name];

const noop = () => undefined;
const textOf = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

const image = (kind, order, alt) => ({ imageId: `${kind}-${order}`, kind, alt, order, width: 1200, height: 1600, version: 1, url: `https://img.peaket.example/production/${kind}-${order}`, derivatives: {} });
const images = async (list) => renderToStaticMarkup(createElement(await component('EditImages'), { productionId: 'P1', images: list, onUploaded: noop }));
const details = (n) => Array.from({ length: n }, (_, i) => image('DETAIL', i, `상세 글 ${i}`));

test('WI-18 ⑤ 올라간 이미지의 종류와 대체 텍스트를 포스터부터 상세 순서대로 보이고 포스터 바꾸기와 남은 장수를 알린다', async () => {
  const text = textOf(await images([image('DETAIL', 1, '둘째 상세'), image('DETAIL', 0, '첫 상세'), image('POSTER', 0, '포스터 글')]));
  const at = ['포스터 글', '첫 상세', '둘째 상세'].map((alt) => text.indexOf(alt));
  assert.ok(at.every((i) => i >= 0), text);
  assert.deepEqual([...at].sort((a, b) => a - b), at);
  assert.match(text, /포스터 바꾸기/);
  assert.match(text, /8장/);
});

test('WI-18 ⑥ 이미지가 없으면 포스터와 상세가 저마다 판매 승인 요청에 필요하다고 알린다', async () => {
  const text = textOf(await images([]));
  assert.equal(text.match(/판매 승인 요청에 필요/g)?.length, 2);
  assert.doesNotMatch(text, /포스터 바꾸기/);
});

test('WI-18 ⑦ 상세가 10장이면 상세 고르기만 잠기고 포스터는 바꿀 수 있다', async () => {
  const open = async (list) => [...(await images(list)).matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)].filter(([, a, body]) => textOf(body) === '파일 선택' && !/ disabled=""/.test(a)).length;
  assert.equal(await open([image('POSTER', 0, 'p'), ...details(9)]), 2);
  assert.equal(await open([image('POSTER', 0, 'p'), ...details(10)]), 1);
});

const event = (n, o = {}) => ({
  eventId: `3f0c5a52-7b1e-4c39-9d57-0a6f1f3f2b1${n}`,
  version: 7,
  pending: false,
  openAt: '2026-12-10T11:00:00.000Z',
  lobbyMinutes: 10,
  entryOpensAt: '2026-12-24T09:00:00.000Z',
  startsAt: '2026-12-24T10:00:00.000Z',
  endsAt: '2026-12-24T12:00:00.000Z',
  reentryAllowed: false,
  lobbyShuffle: true,
  openBatch: true,
  seatAssignment: 'PICK',
  perPersonLimit: 4,
  status: 'SCHEDULED',
  saleStatus: null,
  soldPercent: null,
  entryClosedAt: null,
  ...o,
});
const rounds = async (events, o = {}) => renderToStaticMarkup(createElement(await component('EditRoundTimes'), { events, runningMinutes: 120, approved: false, onSaved: noop, ...o }));
const timeInputs = (html) => [...html.matchAll(/<input\b[^>]*type="datetime-local"[^>]*>/g)].map(([t]) => ({ id: / id="([^"]*)"/.exec(t)?.[1], value: / value="([^"]*)"/.exec(t)?.[1] }));

test('WI-19 ⑦ 고칠 수 있는 회차는 등록 화면과 같은 차례의 시각 칸 넷에 지금 값을 한국 시각으로 보인다', async () => {
  const fields = timeInputs(await rounds([event(1), event(2, { startsAt: '2026-12-25T10:00:00.000Z', endsAt: '2026-12-25T12:00:00.000Z', entryOpensAt: null })]));
  assert.deepEqual(fields.map((f) => f.value), ['2026-12-24T19:00', '2026-12-24T21:00', '2026-12-24T18:00', '2026-12-10T20:00', '2026-12-25T19:00', '2026-12-25T21:00', '', '2026-12-10T20:00']);
  assert.ok(fields.every((f) => f.id));
  assert.equal(new Set(fields.map((f) => f.id)).size, 8);
});

test('WI-19 ⑧ 승인 이력이 있는 공연과 취소된 회차는 시각과 잠긴 까닭을 글로만 보인다', async () => {
  for (const [o, approved, why] of [
    [{}, true, /승인/],
    [{ status: 'CANCELLED' }, false, /취소/],
  ]) {
    const html = await rounds([event(1, o)], { approved });
    assert.deepEqual(timeInputs(html), [], String(why));
    assert.match(textOf(html), why);
    assert.match(textOf(html), /19:00/);
  }
});

test('WI-19 ⑨ 승인된 적이 없는 공연은 오픈 시각이 지난 회차도 고칠 수 있고, 취소된 회차만 잠근다', async () => {
  const html = await rounds([event(1, { openAt: '2020-01-01T11:00:00.000Z' }), event(2, { status: 'CANCELLED' })]);
  assert.equal(timeInputs(html).length, 4);
});

test('WI-18 ⑧_WI-19 ⑩ 고치기 화면이 두 부품을 그리고, 이미지는 등록 화면의 올리기 함수를, 회차는 그 회차의 버전으로 고치기 API를 쓰며 시각을 자동으로 채우지 않는다', () => {
  const live = read('./LiveEditProduction.tsx');
  assert.match(live, /<EditImages\b/);
  assert.match(live, /<EditRoundTimes\b/);
  assert.match(read('./live/EditImages.tsx'), /runUploads\(/);
  const round = read('./live/EditRoundTimes.tsx');
  assert.match(round, /updatePartnerEvent\([\s\S]{0,120}ifMatchOf\(/);
  assert.doesNotMatch(round, /fillRoundTimes/);
  assert.match(read('../../../shared/api/partner-live.ts'), /OPERATIONS\.updatePartnerEvent\b/);
});
