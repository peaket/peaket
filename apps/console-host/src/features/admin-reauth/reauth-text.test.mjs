// 재인증 창의 글이 지금 하는 작업을 말하는지(SCR-046·SCR-047). 기본 글을 두었을 때 연기 확정과 계약 승인에서 '회차 취소 확정'이라고 보였다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('SCR-047 회차 연기를 확정할 때 재인증 글이 요청 종류를 따라간다', () => {
  assert.match(read('../../pages/cancellation/ui/ApproveAction.tsx'), /description=\{`회차 \$\{kindLabel\(detail\.kind\)\} 확정은 되돌릴 수 없습니다/);
});

test('SCR-046 계약 조건 변경 승인의 재인증 글이 계약 조건 변경을 말한다', () => {
  assert.match(read('../../pages/cs-approvals/ui/ContractApprovalCard.tsx'), /description=\{approvalReauthText\('CONTRACT_TERMS_CHANGE'\)\}/);
});

test('CMP-064 관제 재인증 창은 누구의 재인증인지 개발자 말(admin)이 아니라 관제 계정이라고 적는다', () => {
  const badge = read('./ReauthDialog.tsx').match(/<span className="badge badge-primary">([\s\S]*?)<\/span>/)?.[1] ?? '';
  assert.match(badge, /관제 계정/);
  assert.doesNotMatch(badge, /admin/);
});
