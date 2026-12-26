// 내 계정에 임시저장(ADR-0607 결정 3~6). 서버는 판과 이미지 줄을 지키는 작은 대역이다. 실제 서버의 규칙은 core-svc partner-draft 시험이 본다.
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { openDraftDb } from './lib/draft-db.ts';
import { fromAccountContent, toAccountContent } from './model/account-content.ts';
import { accountOpeningOf } from './model/account-open.ts';
import { AccountSave } from './model/account-save.ts';
import { DraftAutosave } from './model/autosave.ts';
import { accountSaveText } from './model/save-text.ts';

const db = openDraftDb();
const ID = '3f0c5a52-7b1e-4c39-9d57-0a6f1f3f2b11';
const AT = '2026-12-27T05:20:00.000Z';
const problem = (status, type = 'x') => Object.assign(new Error(type), { status, type });
const file = (name) => new File([name], name, { type: 'image/png' });
const DOC = {
  canvas: { width: 1000, height: 800 }, stage: [{ kind: 'RECT', points: [[0, 0], [10, 0], [10, 10], [0, 10]], name: '무대' }], order: ['s1'], priceTiers: [{ tierId: 't1', name: 'R석', price: null }],
  sections: { s1: { sectionId: 's1', name: 'A', tierId: 't1', shape: { kind: 'POLYGON', points: [[0, 0], [500, 0], [500, 300]] }, seats: [{ seatId: 'new-1', row: '가', number: 1, x: 50, y: 50, wheelchair: true }] } },
};
beforeEach(() => db.removeSavedBefore(Infinity));

/** 서버의 초안 하나. row가 null이면 없다 */
function serverWith(row = null) {
  const s = { row, puts: [], sent: [], failImage: null, onPut: () => {} };
  s.deps = {
    put: async (_id, version, body) => {
      s.onPut();
      if (s.row === null && version !== 0) throw problem(404);
      if (s.row !== null && s.row.version !== version) throw problem(412);
      s.puts.push(body);
      const keys = [...(body.content.wizard?.draft.images ?? []).map((x) => x.key), ...(body.content.trace ? ['trace'] : [])];
      s.row = { version: version + 1, images: (s.row?.images ?? []).filter((k) => keys.includes(k)) };
      return { version: s.row.version, updatedAt: AT, images: s.row.images.map((imageKey) => ({ imageKey })) };
    },
    putImage: async (_id, key, _kind, f) => {
      if (s.failImage === key) throw problem(422);
      s.sent.push([key, f.name]);
      s.row.images.push(key);
    },
    list: async () => (s.row ? [{ draftId: ID, version: s.row.version, updatedAt: AT }] : []),
    remove: async () => void (s.row = null),
  };
  return s;
}
const autosaveOf = (initial = {}) => new DraftAutosave({ db, accountKey: 'A'.repeat(22), draftId: ID, now: () => 1, initial });
const input = (o = {}) => ({ title: ' 겨울 콘서트 ', images: [], ...o });

test('ADR-0607 PD-50 계정에 보냈다가 받은 내용은 그대로다: 가격이 빈 등급, 자리표시 좌석, 멱등 키', () => {
  const content = { wizard: { v: 1, draft: { title: '가' } }, seatmap: { doc: DOC, version: 3 }, requestKey: { key: ID, body: '{}' }, registered: { productionId: ID, eventIds: [], hasSeatmap: false, imageKeys: [] } };
  const sent = JSON.parse(JSON.stringify(toAccountContent(content)));
  assert.equal('priceTiers' in sent.seatmap.layout, false);
  assert.deepEqual(fromAccountContent(sent), content);
});

test('ADR-0607 PD-51 저장하면 그 판에 이어지고, 저장하는 사이나 그 뒤에 바꾸면 저장하지 않은 변경이 있다고 한다', async () => {
  const server = serverWith();
  const autosave = autosaveOf({ wizard: { v: 1, draft: { images: [] } }, step: 3 });
  const account = new AccountSave(ID, autosave, server.deps);
  await account.save(input());
  assert.deepEqual([server.puts[0].title, server.puts[0].step], ['겨울 콘서트', 3]);
  assert.deepEqual(autosave.value().account, { version: 1, savedAt: AT, hasChanges: false, imageKeys: [] });
  assert.equal(accountSaveText(account.getState(), autosave.value().account), '내 계정에 임시저장됨 14:20');
  autosave.change({ step: 4 });
  assert.equal(autosave.value().account.hasChanges, false);
  server.onPut = () => autosave.change({ wizard: { v: 1, draft: { images: [], title: '더 씀' } } });
  await account.save(input());
  assert.equal(accountSaveText(account.getState(), autosave.value().account), '계정에 저장하지 않은 변경이 있습니다');
  // 이음도 이 브라우저에 남아 새로고침 뒤 같은 판에 저장한다
  assert.equal((await db.get(autosave.key)).account.version, 2);
});

test('ADR-0607 PD-52 다른 곳에서 먼저 저장했거나 지웠으면 덮지도 되살리지도 않고, 사람이 고른 뒤에만 보낸다', async () => {
  const server = serverWith({ version: 5, images: [] });
  const autosave = autosaveOf({ wizard: { v: 1, draft: { images: [] } }, account: { version: 4, savedAt: AT, hasChanges: true, imageKeys: [] } });
  const account = new AccountSave(ID, autosave, server.deps);
  await account.save(input());
  assert.deepEqual(account.getState(), { status: 'conflict', version: 5, updatedAt: AT });
  assert.deepEqual([server.puts.length, autosave.value().account.version], [0, 4]);
  await account.overwrite(input());
  assert.deepEqual([server.row.version, account.getState().status], [6, 'idle']);
  server.row = null;
  await account.save(input());
  assert.deepEqual([server.row, account.getState().status], [null, 'gone']);
  await account.recreate(input());
  assert.equal(server.row.version, 1);
});

test('ADR-0607 PD-53 이미지는 담기지 않은 것만 한 장씩 보내고, 하나가 실패해도 나머지는 담으며 다 담기 전에는 저장됐다고 하지 않는다', async () => {
  const server = serverWith();
  const images = ['a', 'b', 'c'].map((key) => ({ key, kind: 'DETAIL' }));
  const autosave = autosaveOf({ wizard: { v: 1, draft: { images } } });
  const account = new AccountSave(ID, autosave, server.deps);
  for (const { key } of images) await autosave.putFile(key, file(`${key}.png`));
  const all = input({ images });
  server.failImage = 'b';
  await account.save(all);
  assert.deepEqual(server.sent.map(([k]) => k), ['a', 'c']);
  assert.match(account.getState().message, /이미지 1장을 담지 못했습니다/);
  assert.equal(accountSaveText(account.getState(), autosave.value().account), '');
  server.failImage = null;
  await account.save(all);
  assert.deepEqual(server.sent.map(([k]) => k), ['a', 'c', 'b']);
  assert.equal(account.getState().status, 'idle');
  // 파일을 바꾼 줄은 다시 담는다
  await autosave.putFile('a', file('a2.png'));
  assert.equal(autosave.value().account.hasChanges, true);
  await account.save(all);
  assert.deepEqual(server.sent.at(-1), ['a', 'a2.png']);
});

test('ADR-0607 PD-54 실패는 까닭을 말하고, 다 쓰고 지울 때는 이음도 끊는다', async () => {
  const server = serverWith();
  const autosave = autosaveOf({ wizard: { v: 1, draft: { images: [] } } });
  const account = new AccountSave(ID, autosave, server.deps);
  for (const [error, message, isUnauthorized] of [[problem(409, 'partner-draft-limit'), /20개까지/, false], [problem(413), /너무 커서/, false], [problem(401), /하지 못했습니다/, true], [new Error('network'), /하지 못했습니다/, false]]) {
    server.onPut = () => {
      throw error;
    };
    await account.save(input());
    assert.match(account.getState().message, message);
    assert.equal(account.getState().isUnauthorized, isUnauthorized);
  }
  server.onPut = () => {};
  await account.save(input());
  await account.discard();
  assert.deepEqual([server.row, autosave.value().account], [null, undefined]);
});

test('ADR-0607 PD-55 계정 초안을 열 때: 이 브라우저에만 있는 변경이 있으면 묻고, 없으면 묻지 않는다', () => {
  const link = (version, hasChanges) => ({ account: { version, hasChanges, savedAt: AT, imageKeys: [] } });
  const cases = [
    [undefined, { version: 2 }, 'account'],
    [link(2, false), { version: 2 }, 'local'],
    [link(1, false), { version: 2 }, 'account'],
    [link(2, true), { version: 2 }, 'ask'],
    [link(1, true), { version: 2 }, 'ask'],
    [{}, { version: 2 }, 'ask'],
    [link(1, false), null, 'local'],
    [undefined, null, 'missing'],
  ];
  for (const [local, server, want] of cases) assert.equal(accountOpeningOf(local, server), want, JSON.stringify([local, server]));
});

test('ADR-0608 PD-56 좌석맵의 밑그림은 초안과 함께 담기고 그림은 한 번만 보낸다', async () => {
  const server = serverWith();
  const trace = { x: 1.5, y: 2, width: 300, height: 200, rotation: 10, opacity: 0.5, isHidden: false };
  const autosave = autosaveOf({ trace });
  await autosave.putFile('trace', file('hall.png'));
  const account = new AccountSave(ID, autosave, server.deps);
  await account.save(input());
  assert.deepEqual(server.puts[0].content, { trace });
  assert.deepEqual(server.sent, [['trace', 'hall.png']]);
  assert.deepEqual(fromAccountContent(server.puts[0].content), { trace });
});
