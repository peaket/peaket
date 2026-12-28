// SCR-064 화면 값 시험: 목록·상세·권한 이력 매핑, 표기, 역할 권한, 입력 검사, 오류 글, ETag.
// 정본: docs/api/openapi.yaml AdminAccount·AdminAccountDetail·AdminPermissionChange, authz-matrix §6.1,
// d5 §7.12, docs/frontend.md §4.1(서버 title·detail 원문을 보이지 않는다).
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';

register('../../dashboard/ui/board.test.resolve.mjs', import.meta.url);
globalThis.__PREVIEW__ = false;

const M = await import('./accounts.ts');
const { ACC1 } = await import('./accounts.test.fakes.mjs');

test('SCR064_ 목록 응답을 화면 행으로 바꾸고 ID 없는 줄과 모르는 지정은 버린다', () => {
  const page = M.mapAccountPage({
    items: [
      {
        adminAccountId: ACC1,
        emailMasked: 'mi***@peaket.example',
        displayName: ' 민호 ',
        role: 'operator',
        status: 'ACTIVE',
        lockKind: 'TIMED',
        lockReason: 'FAILED_ATTEMPTS',
        lockedUntil: '2026-10-15T13:56:00.000Z',
        totpEnrolled: true,
        passkeyCount: 2,
        designations: ['FRAUD_INVESTIGATOR', 'UNKNOWN'],
        lastLoginAt: '2026-10-15T05:20:00.000Z',
        version: 3,
      },
      { displayName: 'ID 없음' },
      { adminAccountId: 'x', role: 'partner_admin', group: 'PARTNER', status: 'INVITED' },
    ],
    nextCursor: 'next',
  });
  assert.deepEqual(page.items.map((a) => [a.adminAccountId, a.displayName, a.role, a.group, a.status]), [
    [ACC1, '민호', 'operator', 'OPS', 'ACTIVE'],
    ['x', null, 'partner_admin', 'PARTNER', 'INVITED'],
  ]);
  assert.deepEqual(page.items[0].designations, ['FRAUD_INVESTIGATOR']);
  assert.equal(page.items[0].lockKind, 'TIMED');
  assert.equal(page.items[0].passkeyCount, 2);
  assert.equal(page.items[1].totpEnrolled, false);
  assert.equal(page.items[1].version, 0);
  assert.equal(page.nextCursor, 'next');
});

test('SCR064_ 모르는 역할·상태는 닫히는 쪽 기본값(viewer·초대됨)으로 두고 없는 목록은 빈 쪽이다', () => {
  const a = M.mapAccount({ adminAccountId: ACC1, role: 'root', status: 'DELETED', group: 'OTHER' });
  assert.equal(a.role, 'viewer');
  assert.equal(a.status, 'INVITED');
  assert.equal(a.group, 'OPS');
  assert.deepEqual(M.mapAccountPage(null), { items: [], nextCursor: null });
});

test('SCR064_ 상세는 세션을 붙이고, 권한 이력은 성공한 알려진 동작만 옮긴다', () => {
  const detail = M.mapAccountDetail({
    ...M.mapAccount({ adminAccountId: ACC1, role: 'operator', version: 4 }),
    sessions: [
      { sessionId: 's1', browser: 'Chrome', os: 'Windows', createdAt: '2026-10-15T05:20:00.000Z', lastActiveAt: '2026-10-15T09:58:00.000Z' },
      { browser: 'Safari' },
    ],
  });
  assert.equal(detail.sessions.length, 1);
  assert.deepEqual(detail.sessions[0], {
    sessionId: 's1',
    browser: 'Chrome',
    os: 'Windows',
    createdAt: '2026-10-15T05:20:00.000Z',
    lastActiveAt: '2026-10-15T09:58:00.000Z',
  });
  assert.equal(M.mapAccountDetail(null), null);

  const page = M.mapPermissionPage({
    items: [
      { changedAt: '2026-10-15T05:20:00.000Z', action: 'DESIGNATED', designationKind: 'ACCESS_REVIEWER', actorAdminAccountId: 'a1', actorRole: 'commander', reason: '문서 12호' },
      { changedAt: '2026-10-15T05:20:00.000Z', action: 'NOT_REAL' },
      { action: 'REMOVED' },
    ],
    nextCursor: null,
  });
  assert.equal(page.items.length, 1);
  assert.equal(page.items[0].designationKind, 'ACCESS_REVIEWER');
  assert.equal(page.items[0].actorRole, 'commander');
  assert.equal(page.items[0].reason, '문서 12호');
});

test('SCR064_ 목록·상세는 계약 칸만 옮기고 원문 이메일·비밀번호 해시 같은 모르는 칸은 버린다', () => {
  const a = M.mapAccount({
    adminAccountId: ACC1,
    emailMasked: 'mi***@peaket.example',
    email: 'minho@peaket.example',
    passwordHash: 'secret',
    role: 'operator',
    status: 'ACTIVE',
    version: 3,
  });
  assert.equal(a.emailMasked, 'mi***@peaket.example');
  assert.equal('email' in a, false);
  assert.equal('passwordHash' in a, false);
  const d = M.mapAccountDetail({ ...a, sessions: [{ sessionId: 's1', browser: 'Chrome', os: 'Windows', createdAt: '', lastActiveAt: '', refreshToken: 'secret' }] });
  assert.equal('refreshToken' in d.sessions[0], false);
});

test('SCR064_ 역할·인증 앱·세션·이름 표기', () => {
  assert.equal(M.roleLabel('operator'), 'operator');
  assert.equal(M.roleLabel('partner_admin'), '파트너 관리자');
  assert.equal(M.authenticatorText({ status: 'ACTIVE', totpEnrolled: true, passkeyCount: 1 }), '등록됨 · 패스키 1개');
  assert.equal(M.authenticatorText({ status: 'INVITED', totpEnrolled: false, passkeyCount: 0 }), '등록 전');
  assert.equal(M.sessionLabel({ sessionId: 's1', browser: 'Chrome', os: 'Windows', createdAt: '', lastActiveAt: '' }), 'Chrome · Windows');
  assert.equal(M.accountName({ displayName: null, emailMasked: 'mi***@peaket.example' }), 'mi***@peaket.example');
  assert.equal(M.accountName({ displayName: null, emailMasked: '', status: 'REMOVED' }), '삭제된 계정');
});

test('SCR-064 상태 배지는 넷이고(초대됨·활성·잠김·삭제) 잠금과 초대의 갈래는 상세 글에서 나눈다', () => {
  const a = (over) => ({ status: 'ACTIVE', lockKind: 'NONE', ...over });
  const label = (over) => M.badgeOf(a(over)).label;
  assert.deepEqual([label({}), label({ status: 'INVITED' }), label({ status: 'INVITE_EXPIRED' }), label({ lockKind: 'TIMED' }), label({ lockKind: 'PROTECT' }), label({ status: 'REMOVED' })], ['활성', '초대됨', '초대됨', '잠김', '잠김', '삭제']);
  const text = (over) => M.accountNotice(a(over))?.text;
  assert.equal(text({}), undefined);
  assert.match(text({ lockKind: 'PROTECT', lockReason: 'SECOND_FACTOR_FAILURES' }), /인증 앱·복구 코드를 5회 연속/);
  assert.match(text({ lockKind: 'PROTECT', lockReason: 'PASSWORD_FAILURE_TOTAL' }), /비밀번호가 100번/);
  assert.match(text({ lockKind: 'TIMED', lockReason: 'FAILED_ATTEMPTS' }), /본인이 업무 이메일 링크와 인증 앱 코드로 풉니다$/);
  assert.match(text({ status: 'INVITED', inviteExpiresAt: '2026-10-15T05:00:00.000Z' }), /10\/15\(목\) 14:00 KST까지/);
  assert.equal(text({ status: 'INVITE_EXPIRED' }), '초대가 만료되었습니다');
});

test('SCR-064 재초대·삭제는 상태마다 까닭이 다르고, 자기 계정·operator의 관제 계정·commander 삭제를 막는다', () => {
  const a = (over = {}) => ({ adminAccountId: 'x', role: 'operator', status: 'ACTIVE', lockKind: 'NONE', ...over });
  assert.deepEqual([a({ status: 'INVITED' }), a({ status: 'INVITE_EXPIRED' }), a({ lockKind: 'PROTECT' }), a({ lockKind: 'TIMED' }), a(), a({ status: 'REMOVED' })].map(M.reinviteReasonOf), ['RESEND', 'RESEND', 'PROTECT_LOCK', 'CREDENTIAL_LOST', 'CREDENTIAL_LOST', null]);
  for (const issue of [M.reinviteOpenIssue, M.removalOpenIssue, M.roleOpenIssue]) {
    assert.equal(issue('commander', 'me', a()), null);
    assert.equal(issue('commander', 'x', a()), '자기 권한은 바꿀 수 없습니다');
    assert.match(issue('operator', 'me', a()), /commander가 다룹니다/);
    assert.equal(issue('operator', 'me', a({ role: 'partner_admin' })), null);
  }
  assert.match(M.removalOpenIssue('commander', 'me', a({ role: 'commander' })), /commander 역할을 먼저 거두세요/);
  assert.equal(M.reinviteOpenIssue('commander', 'me', a({ role: 'commander' })), null);
});

test('SCR064_ 권한 이력 글은 역할·지정의 바뀐 값을 함께 보인다', () => {
  const c = M.mapPermissionChange({ changedAt: '2026-10-15T05:20:00.000Z', action: 'ROLE_CHANGED', fromRole: 'viewer', toRole: 'operator', actorAdminAccountId: 'a1', actorRole: 'commander' });
  assert.equal(M.permissionText(c), '역할 변경 viewer → operator');
  assert.match(M.permissionMeta(c), /^10\/15\(목\) 14:20 KST · commander$/);
  const d = M.mapPermissionChange({ changedAt: '2026-10-15T05:20:00.000Z', action: 'DESIGNATED', designationKind: 'FRAUD_INVESTIGATOR', actorAdminAccountId: 'a1', actorRole: 'commander' });
  assert.equal(M.permissionText(d), '지정 부정 거래 조사관');
});

test('SCR064_ 초대 역할은 operator가 파트너만, commander가 commander를 뺀 전부다', () => {
  assert.deepEqual(M.inviteRolesFor('operator'), ['partner_admin', 'partner_member']);
  assert.deepEqual(M.inviteRolesFor('commander'), ['viewer', 'operator', 'cs_agent', 'cs_lead', 'partner_admin', 'partner_member']);
  assert.deepEqual(M.inviteRolesFor('viewer'), []);
  assert.deepEqual(M.roleChoicesFor('operator', 'operator'), []);
  assert.deepEqual(M.roleChoicesFor('operator', 'partner_admin'), ['partner_admin', 'partner_member']);
  assert.deepEqual(M.roleChoicesFor('commander', 'cs_agent'), ['viewer', 'operator', 'commander', 'cs_agent', 'cs_lead']);
});

test('SCR064_ 초대·역할 변경 입력 검사는 서버 규칙을 화면에서 먼저 막는다', () => {
  const good = { email: 'minho@peaket.example', displayName: '민호', role: 'operator', promoterId: '' };
  assert.equal(M.inviteIssue(good, 'commander'), null);
  assert.match(M.inviteIssue({ ...good, role: 'commander' }, 'commander'), /초대할 수 없/);
  assert.match(M.inviteIssue({ ...good, email: 'not-an-email' }, 'commander'), /이메일/);
  assert.match(M.inviteIssue({ ...good, displayName: '' }, 'commander'), /표시 이름/);
  assert.match(M.inviteIssue({ ...good, role: 'partner_admin' }, 'commander'), /파트너사/);
  assert.match(M.inviteIssue(good, 'operator'), /파트너 계정만/);
  assert.deepEqual(M.inviteBodyOf({ ...good, role: 'partner_admin', promoterId: ' p1 ' }), { email: 'minho@peaket.example', displayName: '민호', role: 'partner_admin', promoterId: 'p1' });
  assert.deepEqual(M.inviteBodyOf(good), { email: 'minho@peaket.example', displayName: '민호', role: 'operator' });

  const target = M.mapAccount({ adminAccountId: ACC1, role: 'operator', status: 'ACTIVE', version: 3 });
  assert.equal(M.changeRoleIssue({ actorRole: 'commander', actorAccountId: 'other', target, role: 'viewer', reason: '권한 축소' }), null);
  assert.match(M.changeRoleIssue({ actorRole: 'commander', actorAccountId: ACC1, target, role: 'viewer', reason: '권한 축소' }), /자기 계정/);
  assert.match(M.changeRoleIssue({ actorRole: 'operator', actorAccountId: 'other', target, role: 'viewer', reason: '권한 축소' }), /파트너 계정/);
  assert.match(M.changeRoleIssue({ actorRole: 'commander', actorAccountId: 'other', target, role: 'partner_admin', reason: '권한 축소' }), /파트너 역할과 관제 역할/);
  assert.match(M.changeRoleIssue({ actorRole: 'commander', actorAccountId: 'other', target, role: 'viewer', reason: '' }), /사유/);
  assert.match(M.changeRoleIssue({ actorRole: 'commander', actorAccountId: 'other', target: { ...target, status: 'REMOVED' }, role: 'viewer', reason: '권한 축소' }), /삭제한 계정/);
});

test('SCR064_ 403·404·409·412·428·422를 우리 글로 바꾼다', () => {
  assert.match(M.accountProblem({ status: 403, type: 'reauth-required' }), /다시 인증/);
  assert.match(M.accountProblem({ status: 403, type: 'self-target-forbidden' }), /자기 계정/);
  assert.match(M.accountProblem({ status: 403, type: 'admin-role-not-allowed' }), /역할의 계정/);
  assert.match(M.accountProblem({ status: 404 }), /찾을 수 없습니다/);
  assert.match(M.accountProblem({ status: 409, type: 'last-partner-admin' }), /마지막 관리자/);
  assert.match(M.accountProblem({ status: 409, type: 'admin-account-state-conflict' }), /계정 상태/);
  assert.match(M.accountProblem({ status: 412 }), /먼저 고쳤습니다/);
  assert.match(M.accountProblem({ status: 428 }), /다시 읽은 뒤/);
  assert.match(M.accountProblem({ status: 422, type: 'unknown-promoter' }), /등록되지 않은 파트너사/);
  assert.match(M.accountProblem({ status: 503, type: 'reauth-unavailable' }), /다시 인증/);
});

test('SCR064_ If-Match 판은 상세 응답의 ETag를 쓰고 없으면 version으로 만든다', () => {
  assert.equal(M.etagOf(3), '"3"');
  assert.equal(M.etagOf(0), null);
  assert.equal(M.etagOf(undefined), null);
  assert.equal(M.etagFrom({ get: (n) => (n.toLowerCase() === 'etag' ? '"7"' : null) }, 3), '"7"');
  assert.equal(M.etagFrom({ get: () => 'W/"8"' }, 3), 'W/"8"');
  assert.equal(M.etagFrom({ get: () => 'garbage' }, 3), '"3"');
  assert.equal(M.etagFrom(undefined, 0), null);
});

test('SCR-064 지정은 활성 commander만, 부정 거래 조사관은 cs_lead도 되고, 자기 자신과 함께 둘 수 없는 지정은 막는다(authz-matrix §3.7)', async () => {
  const { designationBlock, designationOpenIssue } = await import('./accounts.ts');
  const a = (over = {}) => ({ adminAccountId: 'x', role: 'commander', status: 'ACTIVE', designations: [], ...over });
  for (const k of ['FRAUD_INVESTIGATOR', 'ACCESS_REVIEWER', 'PSEUDONYM_HANDLER']) assert.equal(designationBlock(a(), 'me', k), null, k);
  assert.equal(designationBlock(a({ role: 'cs_lead' }), 'me', 'FRAUD_INVESTIGATOR'), null);
  assert.match(designationBlock(a({ role: 'cs_lead' }), 'me', 'ACCESS_REVIEWER'), /commander 계정만/);
  assert.match(designationBlock(a({ role: 'operator' }), 'me', 'FRAUD_INVESTIGATOR'), /cs_lead/);
  assert.match(designationBlock(a(), 'x', 'FRAUD_INVESTIGATOR'), /자기 자신/);
  assert.match(designationBlock(a({ status: 'INVITED' }), 'me', 'FRAUD_INVESTIGATOR'), /활성 계정/);
  assert.match(designationBlock(a({ designations: ['PSEUDONYM_HANDLER'] }), 'me', 'FRAUD_INVESTIGATOR'), /함께 둘 수 없습니다/);
  assert.equal(designationBlock(a({ designations: ['PSEUDONYM_HANDLER'] }), 'me', 'ACCESS_REVIEWER'), null);
  assert.match(designationOpenIssue('operator', a()), /commander가 합니다/);
  assert.match(designationOpenIssue('commander', a({ role: 'partner_admin' })), /파트너/);
  assert.equal(designationOpenIssue('commander', a({ role: 'viewer', designations: ['ACCESS_REVIEWER'] })), null, '남은 지정은 거둘 수 있어야 한다');
});
