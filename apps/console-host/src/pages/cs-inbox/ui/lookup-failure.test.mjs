// 못 읽은 것과 없는 것을 가르는 시험(CLEANUP-ops 2026-12-24, 정리 목록 lane2:436·437).
// 정본: docs/design/d5-screen-blueprint.md 상태 표(불러오지 못하면 그 사실과 다시 불러오기를 보인다).
// 두 화면 모두 훅과 늦은 가져오기를 써서 그대로 그릴 수 없으므로 연결 코드의 글을 본다. 화면 자체는 실제 서버 확인 몫이다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('LOOKUP ① 이어진 승인을 못 읽으면 없음(null)이 아니라 실패로 남기고, 건 상세에 그 사실과 다시 불러오기를 보인다', () => {
  const page = read('./ConnectedPage.tsx');
  const fn = page.slice(page.indexOf('const loadRelatedApproval'), page.indexOf('const loadDetail'));
  assert.match(fn, /catch \{\s*return \{ approvalId: null, failed: true \};/);
  assert.match(page, /approvalLookupFailed=\{selected\.approvalLookupFailed\}/);
  assert.match(page, /p\.approvalLookupFailed \? \([\s\S]{0,300}role="alert"[\s\S]{0,300}이어진 승인 업무가 있는지 확인하지 못했습니다[\s\S]{0,300}p\.onReload/);
});

test('LOOKUP ② 계약 조건 변경 승인 목록을 못 읽으면 카드가 사라지지 않고 까닭과 다시 불러오기를 보인다', () => {
  const card = read('../../cs-approvals/ui/ContractApprovalCard.tsx');
  assert.doesNotMatch(card, /load\.kind === 'error' \|\| load\.kind === 'loading'\) return null/);
  assert.match(card, /if \(load\.kind === 'error'\)[\s\S]{0,700}role="alert"[\s\S]{0,300}기다리는 요청이 있을 수 있습니다[\s\S]{0,400}다시 불러오기/);
});
