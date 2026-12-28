// SCR-071 ⑧ 사건 기록의 글(d5 §7.19). 서버가 남기는 종류마다 사람이 읽는 글이 있어야 한다.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import '../../../shared/lib/test-render.mjs';

const { eventLine, holdersOf, isMemo, postMatchesOf } = await import('./case-events.ts');
const TEXTS = { reasonOf: (c) => `[${c}]`, timeOf: (at) => String(at) };
const MEMBERS = [{ accountId: 'acc-1', label: '계정 1' }];
const line = (kind, detail = null, over = {}) => eventLine({ seq: 1, kind, actorId: 'adm', note: null, detail, occurredAt: '', ...over }, MEMBERS, TEXTS);

test('SCR-071 서버가 사건 기록에 남기는 종류는 모두 글이 있고, 모르는 종류는 코드를 보이지 않는다', () => {
  const dir = fileURLToPath(new URL('../../../../../../services/ops-svc/src/modules/investigations/', import.meta.url));
  const sources = ['application', 'domain'].flatMap((d) => readdirSync(join(dir, d)).map((f) => readFileSync(join(dir, d, f), 'utf8')));
  // 사건 기록은 순번과 처리자를 함께 적는다. 승인 종류·경보 종류의 kind와 이것으로 가른다
  const kinds = new Set(sources.flatMap((text) => [...text.matchAll(/seq[^\n]*\n?\s*kind: '([A-Z_]+)'/g)].map((m) => m[1])));
  assert.ok(kinds.size > 15, `찾은 종류: ${[...kinds]}`);
  for (const kind of [...kinds, 'APPEAL_NOTICE_DELIVERED', 'APPEAL_NOTICE_FAILED', 'APPEAL_DUE_EXTENDED']) assert.notEqual(line(kind).what, '그 밖의 기록', kind);
  assert.equal(line('SOMETHING_NEW').what, '그 밖의 기록');
});

test('SCR-071 메모·의견·시스템 메모는 같은 종류(NOTE)로 와도 다르게 적고, 조사관이 적은 것만 메모로 센다', () => {
  const memo = { seq: 1, kind: 'NOTE', actorId: 'adm', note: '통화함', detail: { note: '통화함' }, occurredAt: '' };
  const opinion = { ...memo, note: '조사 의견 변경', detail: { field: 'investigatorOpinion', value: '근거가 있다' } };
  const system = { ...memo, actorId: null, note: 'LOCK_RELEASE_FAILED' };
  assert.deepEqual([memo, opinion, system].map(isMemo), [true, false, false]);
  assert.deepEqual(eventLine(memo, MEMBERS, TEXTS), { what: '메모', why: '통화함' });
  assert.deepEqual(eventLine(opinion, MEMBERS, TEXTS), { what: '조사관 의견을 고침', why: '근거가 있다' });
  assert.equal(eventLine(system, MEMBERS, TEXTS).what, '양도 잠금을 풀지 못했습니다');
});

test('SCR-071 철회와 반려, 받은 사람의 진술과 계정의 소명을 가려 적는다', () => {
  assert.equal(line('ACTION_REJECTED', { closeReason: 'WITHDRAWN', reason: '다시 냄' }).what, '조치 요청을 철회함');
  assert.deepEqual(line('ACTION_REJECTED', { reason: '근거 부족' }), { what: '조치 요청을 반려함', why: '근거 부족' });
  assert.equal(line('APPEAL_RECEIVED', { party: 'HOLDER', accountId: 'x' }).what, '표를 받은 분 · 진술을 냄');
  assert.equal(line('APPEAL_RECEIVED', { party: 'PAYER', accountId: 'acc-1' }).what, '계정 1 · 소명을 냄');
});

test('SCR-071 받은 사람은 여러 번 알려도 한 번만 세고, 게시물의 맞은 좌석은 이 사건의 기록에서 센다', () => {
  const asked = (holders) => ({ kind: 'APPEAL_REQUESTED', detail: { notifiedHolders: holders } });
  assert.deepEqual([...holdersOf([asked([{ accountId: 'h', ticketIds: ['t1'] }]), asked([{ accountId: 'h', ticketIds: ['t1', 't2'] }])])], [['h', 2]]);
  const events = [{ kind: 'POST_MATCHED', detail: { postId: 'p1', ticketIds: ['t1', 't2'] } }];
  assert.deepEqual([postMatchesOf(events, 'p1'), postMatchesOf(events, 'p2')], [2, 0]);
});
