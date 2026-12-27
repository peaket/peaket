// SCR-064 배선 시험: 실제 경로는 연결 화면을 쓰고, 디자인 보드는 ?state= 미리보기에만 남긴다.
// 읽기·쓰기 화면이 계약의 생성 호출과 머리(If-Match·X-Reauth-Token·Idempotency-Key)를 쓰는지 소스로 확인한다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { pageSource } from '../../../shared/lib/test-page-source.mjs';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('SCR064_ 실제 경로는 연결 화면을 쓰고 디자인 보드는 ?state= 미리보기에만 남긴다', () => {
  const page = read('./Page.tsx');
  assert.match(page, /__PREVIEW__ && sp\.get\('state'\) \? <BoardPage \/> : <ConnectedPage \/>/);
  assert.match(page, /import \{ ConnectedPage \} from '\.\/ConnectedPage'/);
  const connected = pageSource(new URL('../', import.meta.url));
  assert.doesNotMatch(connected, /board-[dmt]|MainD|MainT|MainM|valsD|PreviewSwitcher/);
  assert.match(connected, /useInfiniteQuery\(\{ \.\.\.accountListQuery\(/);
  assert.match(connected, /useQuery\(\{ \.\.\.accountDetailQuery\(/);
  assert.match(connected, /useInfiniteQuery\(\{ \.\.\.permissionChangesQuery\(/);
  assert.match(connected, /useQuery\(\{ \.\.\.promotersQuery\(/);
  for (const dialog of ['InviteDialog', 'RoleDialog', 'DesignationDialog', 'EndSessionsDialog', 'ReauthDialog']) assert.match(connected, new RegExp(`<${dialog}\\b`), `${dialog}를 그리지 않는다`);
  assert.match(connected, /<AccountWorkspace key=\{list\.selectedId\}/, '고른 계정마다 새로 열지 않는다');
});

test('SCR064_ 읽기 경로는 계약의 목록·상세·권한 이력·파트너사 호출을 쓴다', () => {
  const src = read('../model/accounts-api.ts') + read('../../../shared/api/promoters-query.ts');
  for (const name of ['listOpsAdminAccounts', 'getOpsAdminAccount', 'listOpsAdminAccountPermissionChanges', 'listOpsPromoters']) {
    assert.match(src, new RegExp(`\\b${name}\\b`), `${name} 호출이 없다`);
  }
  assert.match(src, /etagFrom\(r\.headers/);
  assert.match(read('../../../shared/api/ops-read.ts'), /ensureConsoleApi\(\)/);
});

test('SCR064_ 쓰기 경로는 역할 변경 If-Match·권한 변경 재인증·초대 멱등 키를 그대로 쓴다', () => {
  const src = read('../model/account-actions.ts');
  for (const name of ['putOpsAdminAccountRole', 'createOpsAdminAccount', 'deleteOpsAdminAccountSessions', 'deleteOpsAdminAccountSession']) {
    assert.match(src, new RegExp(`\\b${name}\\b`), `${name} 호출이 없다`);
  }
  assert.match(src, /'If-Match': match/);
  assert.match(src, /'X-Reauth-Token': token/);
  assert.match(src, /'Idempotency-Key': intent\.idempotencyKey/);
  assert.match(src, /askReauth\('PERMISSION_CHANGE'\)/);
  assert.match(src, /writeIntent<unknown>\(body, unheardInvite\)/);
});

test('SCR064_ 재인증은 act PERMISSION_CHANGE로 요청하고 공용 대화상자를 쓰지 않는다', () => {
  const src = read('../model/permission-reauth.ts');
  assert.match(src, /act: 'PERMISSION_CHANGE'/);
  assert.match(src, /withPasskey: true/);
  assert.match(src, /hasPasskeyFactor/);
  const dialog = read('./ReauthDialog.tsx');
  assert.match(dialog, /requestPermissionReauth/);
  assert.doesNotMatch(dialog, /features\/admin-reauth\/ReauthDialog/);
});
