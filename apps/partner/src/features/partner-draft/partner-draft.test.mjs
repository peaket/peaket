// 이 브라우저의 초안(ADR-0607 결정 2·5): 저장소·자동 저장·탭 잠금. 저장소는 IndexedDB를 흉내 낸 fake-indexeddb다.
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { openDraftDb } from './lib/draft-db.ts';
import { DraftAutosave } from './model/autosave.ts';
import { DRAFT_KEEP_MS, productionDraftId } from './model/record.ts';
import { openDraftSession, resumableDrafts } from './model/session.ts';

const ME = 'A'.repeat(22);
const OTHER = 'B'.repeat(22);
const NOW = 1_800_000_000_000;
const db = openDraftDb();
const file = (name) => new File([name], name, { type: 'image/png' });
/** 한 브라우저의 잠금. 새로 만들면 브라우저를 다시 켠 것이다 */
function depsOf(o = {}) {
  const held = new Set();
  const lock = async (key) => {
    if (held.has(key)) return null;
    held.add(key);
    return () => void held.delete(key);
  };
  return { db, lock, now: () => NOW, ...o };
}
/** 놓는 일(마지막 쓰기 → 잠금 풀기)이 끝날 때까지 다시 연다 */
async function reopen(deps, account, id) {
  for (;;) {
    const s = await openDraftSession(deps, account, id);
    if (s !== 'in-use') return s;
    await new Promise((r) => setTimeout(r, 1));
  }
}
beforeEach(() => db.removeSavedBefore(Infinity));

test('ADR-0607 PD-02 바뀐 것이 있을 때만 쓰고, 다시 열면 내용과 이미지 파일이 그대로다', async () => {
  const s = await openDraftSession(depsOf(), ME, 'd1');
  await s.autosave.flush();
  assert.deepEqual(await db.list(ME), []);
  s.autosave.change({ wizard: { v: 1 }, step: 2 });
  await s.autosave.putFile('poster', file('p.png'));
  await s.autosave.flush();
  assert.deepEqual(s.autosave.getState(), { status: 'saved', at: NOW });

  const again = await openDraftSession(depsOf(), ME, 'd1');
  assert.deepEqual(again.content, { wizard: { v: 1 }, step: 2 });
  assert.equal(again.restoredFrom, NOW);
  assert.equal(await again.files.get('poster').text(), 'p.png');
});

test('ADR-0607 PD-03 다른 계정의 초안은 목록에도 없고 같은 초안 ID로도 열리지 않는다', async () => {
  const mine = await openDraftSession(depsOf(), ME, 'd1');
  mine.autosave.change({ wizard: '내 것' });
  await mine.autosave.flush();
  assert.deepEqual(await resumableDrafts(depsOf(), OTHER), []);
  const theirs = await openDraftSession(depsOf(), OTHER, 'd1');
  assert.deepEqual([theirs.content, theirs.restoredFrom], [{}, null]);
});

test('ADR-0607 PD-04 로그아웃은 그 계정의 초안과 파일만 지운다', async () => {
  for (const who of [ME, OTHER]) {
    const s = await openDraftSession(depsOf(), who, 'd1');
    s.autosave.change({ wizard: who });
    await s.autosave.putFile('poster', file(who));
    await s.autosave.flush();
  }
  await db.removeAccount(ME);
  assert.deepEqual([(await db.list(ME)).length, (await db.files(`${ME}/d1`)).size], [0, 0]);
  assert.deepEqual([(await db.list(OTHER)).length, (await db.files(`${OTHER}/d1`)).size], [1, 1]);
});

test('ADR-0607 PD-05 한 초안은 한 탭만 연다. 놓을 때 마지막 내용을 먼저 쓴다', async () => {
  const deps = depsOf();
  const first = await openDraftSession(deps, ME, 'd1');
  assert.equal(await openDraftSession(deps, ME, 'd1'), 'in-use');
  assert.notEqual(await openDraftSession(deps, ME, 'd2'), 'in-use');
  first.autosave.change({ wizard: '마지막' });
  first.release();
  assert.equal((await reopen(deps, ME, 'd1')).content.wizard, '마지막');
});

test('ADR-0607 PD-06 쓰지 못하면 실패를 알리고 다음 때 다시 쓴다. 뒤의 쓰기가 앞의 쓰기를 앞지르지 않는다', async () => {
  const written = [];
  let isBroken = true;
  const slow = { ...db, put: async (r) => {
    if (isBroken) throw new DOMException('공간이 없다', 'QuotaExceededError');
    await new Promise((done) => setTimeout(done, r.step === 1 ? 20 : 0));
    written.push(r.step);
  } };
  const a = new DraftAutosave({ db: slow, accountKey: ME, draftId: 'd1', now: () => NOW });
  a.change({ step: 1 });
  await a.flush();
  assert.deepEqual(a.getState(), { status: 'failed' });
  isBroken = false;
  const first = a.flush();
  a.change({ step: 2 });
  await Promise.all([first, a.flush()]);
  assert.equal(written.at(-1), 2);
  assert.equal(a.getState().status, 'saved');
});

test('ADR-0607 PD-07 닫은 초안은 지워지고, 늦게 온 저장이 되살리지 않는다', async () => {
  const s = await openDraftSession(depsOf(), ME, 'd1');
  s.autosave.change({ wizard: 'x' });
  await s.autosave.putFile('poster', file('p'));
  await s.autosave.flush();
  s.autosave.change({ wizard: 'y' });
  const closing = s.autosave.close();
  await Promise.all([closing, s.autosave.flush(), s.autosave.putFile('late', file('l'))]);
  assert.deepEqual([(await db.list(ME)).length, (await db.files(s.autosave.key)).size], [0, 0]);
});

test('ADR-0607 PD-08 이어 할 목록은 최근 차례이고, 7일이 지난 것은 지우고, 등록한 공연의 좌석맵 초안은 넣지 않는다', async () => {
  const put = (draftId, savedAt) => db.put({ key: `${ME}/${draftId}`, accountKey: ME, draftId, savedAt });
  await put('old', NOW - DRAFT_KEEP_MS - 1);
  await put('edge', NOW - DRAFT_KEEP_MS);
  await put('new', NOW - 1);
  await put(productionDraftId('p1'), NOW);
  assert.deepEqual((await resumableDrafts(depsOf(), ME)).map((r) => r.draftId), ['new', 'edge']);
  assert.equal(await db.get(`${ME}/old`), undefined);
});

test('ADR-0607 PD-09 저장소를 읽지 못하면 빈 초안으로 열고 목록은 비어 있다', async () => {
  const broken = Object.fromEntries(Object.keys(db).map((k) => [k, () => Promise.reject(new Error('막힘'))]));
  const s = await openDraftSession(depsOf({ db: broken }), ME, 'd1');
  assert.deepEqual([s.content, s.files.size], [{}, 0]);
  s.autosave.change({ step: 1 });
  await s.autosave.flush();
  assert.equal(s.autosave.getState().status, 'failed');
  assert.deepEqual(await resumableDrafts(depsOf({ db: broken }), ME), []);
});
