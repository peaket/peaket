// SCR-032 법정 조치의 통보 탭 연결(F-07-11, d5 §7.5, openapi /v1/ops/compliance/notices*).
// 정본: d5 3258~3263·3287~3306행, docs/security/authz-matrix.md §4.1(CS는 요약, operator·commander는 원문), ASVS 14.2.6.
// 화면은 기관 이름·요약·사유를 글자 노드로만 넣고, 신고자·작성자 계정·주문·팬 이름을 싣지 않는다.
// 이 시험은 구현 전 트리에서 ConnectedPage·model/notice.ts가 없어 실패한다.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { pageSource } from '../../shared/lib/test-page-source.mjs';

const path = (p) => new URL(p, import.meta.url);
const has = (p) => existsSync(path(p));
const read = (p) => readFileSync(path(p), 'utf8');

test('CMS-01 통보 탭은 미리보기(?state=)가 아닐 때 실제 화면으로 바뀐다', () => {
  assert.equal(has('./ui/ConnectedPage.tsx'), true);
  const page = read('./ui/Page.tsx');
  assert.match(page, /ConnectedPage/);
  assert.match(page, /__PREVIEW__ && [A-Za-z_$][\w$]*\.get\('state'\)/);
});

test('CMS-02 통보 탭은 목록·상세·등록·차단·철회를 실제 생성 호출·멱등키·재읽기로 잇는다', () => {
  assert.equal(has('./ui/ConnectedPage.tsx'), true);
  const connected = pageSource(new URL('./', import.meta.url));
  // 접두어가 아니라 호출 식으로 본다(등록 호출이 없어도 Takedown 이름에 걸리지 않게)
  for (const call of ['listOpsComplianceNotices', 'getOpsComplianceNotice', 'createOpsComplianceNotice', 'createOpsComplianceNoticeTakedown', 'createOpsComplianceNoticeWithdrawal']) {
    assert.match(connected + read('./model/compliance-queries.ts'), new RegExp(`${call}\\s*\\(`), `${call}를 부른다`);
  }
  assert.match(connected, /noticeActionsFor/);
  assert.match(connected, /noticeActionPlan/);
  // 쓰기 세 가지는 Idempotency-Key를 UUID v4로 만들고, 재시도에 같은 키를 쓴다
  assert.match(connected, /idempotency-key/i);
  assert.match(connected, /crypto\.randomUUID\s*\(/);
  assert.match(connected, /2_?000/);
  assert.match(connected, /확인|대화상자|dialog/i);
  // 409·503은 까닭을 보이고 상세·목록을 다시 읽는다
  assert.match(connected, /409/);
  assert.match(connected, /503/);
  assert.match(connected, /loadDetail\s*\(/);
  assert.match(connected, /loadList\s*\(/);
  assert.equal(connected.includes('dangerouslySetInnerHTML'), false);
  assert.equal(connected.includes('innerHTML'), false);
});

test('CMS-03 통보 상세 모델은 계정·주문·팬 이름을 버리고 사유·기관·후기 ID만 남긴다', async () => {
  assert.equal(has('./model/notice.ts'), true);
  const model = read('./model/notice.ts');
  for (const fn of ['noticeViewOf', 'noticeDetailOf', 'noticeFilterOf', 'noticeCreatePlan', 'noticeActionPlan', 'noticeActionsFor']) {
    assert.equal(model.includes(fn), true, `${fn}이 있다`);
  }
  // 동작 시험(기준 트리에서는 모듈이 없어 이 한 건은 실행할 수 없다)
  const m = await import('./model/notice.ts');
  const detail = m.noticeDetailOf({
    view: 'FULL',
    noticeId: 'n1',
    requester: 'AGENCY',
    agencyName: '한국콘텐츠진흥원',
    dueAt: '2026-11-27T00:00:00.000Z',
    status: 'OPEN',
    receivedAt: '2026-11-26T00:00:00.000Z',
    deadline: 'H24',
    reviewIds: ['r1'],
    summary: '요약',
    documents: [],
    takenDownAt: null,
    withdrawnAt: null,
    reporterAccountId: 'a1',
    basisOrderId: 'o1',
    payerName: '김피켓',
    authorDisplay: '김**',
  });
  for (const forbidden of ['reporterAccountId', 'basisOrderId', 'payerName', 'authorDisplay', 'body']) {
    assert.equal(Object.hasOwn(detail, forbidden), false, `${forbidden}를 버린다`);
  }
  assert.deepEqual(detail.reviewIds, ['r1']);
  assert.deepEqual(m.noticeActionsFor(detail, 'cs_agent'), []);
  assert.ok(m.noticeActionsFor(detail, 'operator').includes('TAKEDOWN'));
});

// LCH-160 잔여 2026-12-03(ADR-0400 결정 7): [결과서 다시 만들기]는 POST …/notices/{noticeId}/action-reports(Idempotency-Key 필수)를 생성 함수로 부른다.
// 같은 통보의 재시도는 같은 키(같은 문서가 돌아온다), 성공하면 키를 버린다. 409·503 처리와 다시 읽기는 차단·철회와 같은 run 길이다.
test('C-T16 ⑫ 결과서 다시 만들기는 생성 함수를 같은 통보의 재시도 키와 함께 한 곳에서 부르고, 성공하면 키를 버린다', () => {
  const connected = pageSource(new URL('./', import.meta.url));
  const ops = read('../../../../../packages/api-client/src/gen/endpoints/ops/ops.ts');
  const at = ops.indexOf('export const createOpsComplianceNoticeActionReport = async');
  assert.ok(at >= 0, '생성 함수가 있다');
  assert.match(ops.slice(at, at + 600), /method: 'POST'/);
  assert.equal((connected.match(/createOpsComplianceNoticeActionReport\(/g) ?? []).length, 1);
  assert.match(connected, /createOpsComplianceNoticeActionReport\(id, \{ headers: \{ 'Idempotency-Key': noticeKeyFor\(id, 'REPORT'\) \} \}\)/);
  assert.match(connected, /noticeKeys\.current\.delete\(`REPORT:\$\{id\}`\)/);
  // 차단·철회와 같은 실패 처리·다시 읽기(run)를 탄다
  const call = connected.indexOf('createOpsComplianceNoticeActionReport(');
  const handler = connected.lastIndexOf('regenerate: (notice', call);
  assert.ok(handler >= 0 && connected.lastIndexOf('void run(async', call) > handler, 'run 안에서 부른다');
  assert.match(connected, /onRegenerateReport=\{\(\) => noticeActions\.regenerate\(noticeDetail\)\}/);
});

test('CMS-04 통보 탭은 자료 요청·보안 사고·접속기록 점검 탭과 함께 있다', () => {
  assert.equal(has('./ui/ConnectedPage.tsx'), true);
  const connected = pageSource(new URL('./', import.meta.url));
  assert.match(connected, /자료 요청/);
  assert.match(connected, /보안 사고/);
  assert.match(connected, /접속기록 점검/);
});
