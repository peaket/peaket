// F-09-6-t2 S2(IR096-11): 관리 계정 쓰기의 멱등 키는 '부른 계정 × 작업' 범위다(계획 docs/review/plans/F-09-6-t2.md §3.2·§6 S2).
// 정본: docs/api/guidelines.md §4 '범위'(다른 계정이 같은 키를 보내면 따로 처리), docs/features/identity.md §6
// '상세의 세션 기기 칸·지정 시각·멱등 키 범위' ③(같은 키를 다른 관리 계정이 보내면 앞 응답을 받지 않고 따로 처리되며, 본문이 달라도 422가 아니다.
// 승인으로 끝난 commander 역할 변경은 요청자의 기록으로 본다).
// '따로 처리'는 identity까지 닿는 것을 뜻한다: identity는 request_id로 멱등이라(identity §6 관리 계정 관리 gRPC, ManageAdminAccounts #change)
// 다른 계정의 요청이 같은 request_id로 가면 identity가 앞 결과(already_done)를 돌려줘 실제로는 처리되지 않는다. 그래서 identity 호출 수와 함께
// 두 호출의 request_id가 서로 다른지도 본다(자주 놓친 결함: 소유자·토큰의 계정 대조를 뺀 요청).
// 경계: 실제 ops-svc(AppModule, 메모리 저장소·감사 체인)와 실제 재인증 확인기, identity는 짝 가짜(FakeAdminIdentity)에 request_id 기록만 더한 하위 클래스다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createService, fakeClock } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { AdminAccountProblem, type AdminAccountView, type AdminDesignationView } from '../src/modules/admin-accounts/index.js';
import { MemoryAuditChain } from '../src/modules/audit/index.js';
import { FakeAdminIdentity, reauthKit } from './admin-support.js';
import { FakeIdentity, quiet } from './support.js';

/** identity 짝 가짜에 쓰기 호출의 request_id·부른 계정을 남기는 하위 클래스(동작은 그대로) */
class RequestIdIdentity extends FakeAdminIdentity {
  readonly writes: { method: 'reinvite' | 'changeRole' | 'designate'; adminAccountId: string; actedBy: string; requestId: string }[] = [];

  override async reinvite(i: Parameters<FakeAdminIdentity['reinvite']>[0]): Promise<AdminAccountView> {
    this.writes.push({ method: 'reinvite', adminAccountId: i.adminAccountId, actedBy: i.actedBy, requestId: i.requestId });
    return super.reinvite(i);
  }

  override async changeRole(i: Parameters<FakeAdminIdentity['changeRole']>[0]): Promise<AdminAccountView> {
    this.writes.push({ method: 'changeRole', adminAccountId: i.adminAccountId, actedBy: i.actedBy, requestId: i.requestId });
    return super.changeRole(i);
  }

  override async designate(i: Parameters<FakeAdminIdentity['designate']>[0]): Promise<AdminDesignationView> {
    this.writes.push({ method: 'designate', adminAccountId: i.adminAccountId, actedBy: i.actedBy, requestId: i.requestId });
    return super.designate(i);
  }

  writesOf(method: 'reinvite' | 'changeRole' | 'designate', adminAccountId: string) {
    return this.writes.filter((w) => w.method === method && w.adminAccountId === adminAccountId);
  }
}

const NOW = Date.parse('2026-12-08T01:00:00.000Z');
const PROMOTER = '0194b045-0000-7000-8000-00000000f961';
const clock = fakeClock({ now: NOW });
const identity = new FakeIdentity();
const admin = new RequestIdIdentity();
const kit = reauthKit(() => clock.now());
const audit = new MemoryAuditChain();
let svc: Awaited<ReturnType<typeof createService>>;
let seq = 0;
const newId = () => `0194b045-0000-7000-8000-${String(9_610_000 + ++seq).padStart(12, '0')}`;

beforeAll(async () => {
  svc = await createService({
    name: 'ops-svc-admin-idempotency-scope',
    module: AppModule.register({ memory: true, auditChain: audit, adminAccounts: { identity: admin, reauth: kit.verifier } }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet(),
    adminAuthz: identity,
  });
});
afterAll(async () => {
  await svc?.close();
});

type Who = Record<string, string>;
const idOf = (who: Who) => who['x-user-id']!;
const token = (who: Who, act: 'PERMISSION_CHANGE' | 'APPROVAL' = 'PERMISSION_CHANGE') => kit.token({ accountId: idOf(who), sessionId: who['x-session-id']!, act });
const send = (method: 'POST' | 'PUT', url: string, who: Who, body: unknown, extra: Record<string, string> = {}) =>
  svc.http.inject({ method, url, headers: { ...who, 'content-type': 'application/json', ...extra }, payload: JSON.stringify(body) });
const json = (r: { payload: string }) => (r.payload === '' ? {} : (JSON.parse(r.payload) as Record<string, unknown>));
const succeededOn = (recordType: string, recordId: string) => audit.entries.filter((e) => e.recordType === recordType && e.recordId === recordId && e.record.payload.status === 'SUCCEEDED');
/** 같은 사람이 두 역할을 갖지 않게, 쓰기를 부를 관리 계정 하나(게이트 역할 + identity 쪽 역할) */
const actorOf = (role: 'operator' | 'commander'): Who => {
  const who = identity.ops(role);
  admin.actor(idOf(who), role);
  return who;
};

describe('BOT-152 ⑲ 멱등 키는 부른 계정 범위(IR096-11, F-09-6-t2 S2)', () => {
  test('BOT-152 ⑲-1 다른 operator가 같은 키·같은 본문으로 재초대하면 앞 응답 없이 따로 처리된다(identity 2회·SUCCEEDED 2건)', async () => {
    const a = actorOf('operator');
    const b = actorOf('operator');
    const target = newId();
    admin.seed({ adminAccountId: target, role: 'partner_admin', status: 'INVITE_EXPIRED', promoterId: PROMOTER });
    const key = randomUUID();
    const body = { reasonCode: 'RESEND', reason: '초대 메일 재발송' };

    const first = await send('POST', `/v1/ops/admin-accounts/${target}/invitation`, a, body, { 'idempotency-key': key, 'x-reauth-token': token(a) });
    expect(first.statusCode, first.payload).toBe(200);
    const second = await send('POST', `/v1/ops/admin-accounts/${target}/invitation`, b, body, { 'idempotency-key': key, 'x-reauth-token': token(b) });
    expect(second.statusCode, second.payload).toBe(200);

    const writes = admin.writesOf('reinvite', target);
    expect(writes.map((w) => w.actedBy)).toEqual([idOf(a), idOf(b)]);
    expect(new Set(writes.map((w) => w.requestId)).size, '두 계정의 재초대가 같은 request_id라 identity가 둘째를 앞 결과로 돌려준다').toBe(2);
    expect(succeededOn('ADMIN_ACCOUNT_REINVITED', target).map((e) => e.record.payload.actorAdminAccountId)).toEqual([idOf(a), idOf(b)]);
    // 둘째 응답은 둘째 처리 뒤의 계정이다(재초대마다 판이 오른다)
    expect(json(first)).toMatchObject({ adminAccountId: target, status: 'INVITED', version: 2 });
    expect(json(second)).toMatchObject({ adminAccountId: target, status: 'INVITED', version: 3 });

    // RV-02: 먼저 부른 a의 재전송은 최신인 b의 기록을 지나 자기 기록으로 멱등이다(다시 처리하지 않는다)
    const again = await send('POST', `/v1/ops/admin-accounts/${target}/invitation`, a, body, { 'idempotency-key': key, 'x-reauth-token': token(a) });
    expect(again.statusCode, again.payload).toBe(200);
    expect(admin.writesOf('reinvite', target)).toHaveLength(2);
    expect(succeededOn('ADMIN_ACCOUNT_REINVITED', target)).toHaveLength(2);
    expect(json(again)).toMatchObject({ adminAccountId: target, status: 'INVITED', version: 3 });
  });

  test('BOT-152 ⑲-2 다른 계정이 같은 키·다른 본문으로 역할을 바꾸면 422가 아니고 처리된다', async () => {
    const a = actorOf('operator');
    const b = actorOf('operator');
    const target = newId();
    admin.seed({ adminAccountId: target, role: 'partner_member', status: 'ACTIVE', promoterId: PROMOTER, version: 1 });
    const key = randomUUID();

    const first = await send('PUT', `/v1/ops/admin-accounts/${target}/role`, a, { role: 'partner_admin', reason: '파트너 관리자 승격' }, { 'if-match': '"1"', 'idempotency-key': key, 'x-reauth-token': token(a) });
    expect(first.statusCode, first.payload).toBe(200);
    expect(json(first)).toMatchObject({ adminAccountId: target, role: 'partner_admin', version: 2 });

    const second = await send('PUT', `/v1/ops/admin-accounts/${target}/role`, b, { role: 'partner_member', reason: '담당 변경으로 실무자 복귀' }, { 'if-match': '"2"', 'idempotency-key': key, 'x-reauth-token': token(b) });
    expect(second.statusCode, second.payload).toBe(200);
    expect(String(json(second).type ?? '')).not.toMatch(/idempotency-key-reused$/);
    expect(json(second)).toMatchObject({ adminAccountId: target, role: 'partner_member', version: 3 });

    const writes = admin.writesOf('changeRole', target);
    expect(writes.map((w) => w.actedBy)).toEqual([idOf(a), idOf(b)]);
    expect(new Set(writes.map((w) => w.requestId)).size).toBe(2);
    expect(succeededOn('ADMIN_ACCOUNT_ROLE_CHANGED', target).map((e) => [e.record.payload.actorAdminAccountId, e.record.payload.toRole])).toEqual([
      [idOf(a), 'partner_admin'],
      [idOf(b), 'partner_member'],
    ]);
  });

  test('BOT-152 ⑲-3 다른 commander가 같은 키로 지정하면 앞 응답 없이 따로 처리되고, 같은 종류 지정이 이미 있으면 409 designation-exists다', async () => {
    const a = actorOf('commander');
    const b = actorOf('commander');
    const target = newId();
    admin.seed({ adminAccountId: target, role: 'commander', status: 'ACTIVE' });
    const key = randomUUID();
    const body = { kind: 'ACCESS_REVIEWER', basis: '접속기록 점검자 지정서 2026-12' };

    const first = await send('POST', `/v1/ops/admin-accounts/${target}/designations`, a, body, { 'idempotency-key': key, 'x-reauth-token': token(a) });
    expect(first.statusCode, first.payload).toBe(201);
    expect(json(first)).toMatchObject({ kind: 'ACCESS_REVIEWER', designatedBy: idOf(a) });
    const second = await send('POST', `/v1/ops/admin-accounts/${target}/designations`, b, body, { 'idempotency-key': key, 'x-reauth-token': token(b) });
    // 실제 identity는 같은 종류의 지정이 살아 있으면 DESIGNATION_EXISTS를 주고 ops는 409 designation-exists로 바꾼다.
    // b는 a의 앞 응답(201·designatedBy a)을 받지 않고 자기 요청으로 따로 처리되어 409를 받는다
    expect(second.statusCode, second.payload).toBe(409);
    expect(String(json(second).type ?? '')).toMatch(/designation-exists$/);
    expect(json(second).designatedBy).toBeUndefined();

    const writes = admin.writesOf('designate', target);
    expect(writes.map((w) => w.actedBy)).toEqual([idOf(a), idOf(b)]);
    expect(new Set(writes.map((w) => w.requestId)).size).toBe(2);
    expect(succeededOn('ADMIN_ACCOUNT_DESIGNATED', target).map((e) => e.record.payload.actorAdminAccountId)).toEqual([idOf(a)]);
    expect(
      audit.entries.filter(
        (e) => e.recordType === 'ADMIN_ACCOUNT_DESIGNATED' && e.recordId === target && e.record.payload.status === 'FAILED' && e.record.payload.actorAdminAccountId === idOf(b),
      ),
    ).toHaveLength(1);

    // RV-02: 먼저 부른 a의 재전송은 b의 실패 기록이 더 최신이어도 a의 처음 응답(지정한 사람·시각)이고 다시 처리하지 않는다
    const again = await send('POST', `/v1/ops/admin-accounts/${target}/designations`, a, body, { 'idempotency-key': key, 'x-reauth-token': token(a) });
    expect(again.statusCode, again.payload).toBe(201);
    expect(json(again)).toEqual(json(first));
    expect(admin.writesOf('designate', target)).toHaveLength(2);
    expect(succeededOn('ADMIN_ACCOUNT_DESIGNATED', target)).toHaveLength(1);
  });

  test('BOT-152 ⑲-4 같은 계정의 처음 If-Match 재전송은 같은 계정 뷰(identity 1회)다', async () => {
    const a = actorOf('operator');
    const target = newId();
    admin.seed({ adminAccountId: target, role: 'partner_member', status: 'ACTIVE', promoterId: PROMOTER, version: 1 });
    const key = randomUUID();
    const body = { role: 'partner_admin', reason: '파트너 관리자 승격' };
    const first = await send('PUT', `/v1/ops/admin-accounts/${target}/role`, a, body, { 'if-match': '"1"', 'idempotency-key': key, 'x-reauth-token': token(a) });
    expect(first.statusCode, first.payload).toBe(200);
    const replay = await send('PUT', `/v1/ops/admin-accounts/${target}/role`, a, body, { 'if-match': '"1"', 'idempotency-key': key, 'x-reauth-token': token(a) });
    expect(replay.statusCode, replay.payload).toBe(200);
    expect(json(replay)).toEqual(json(first));
    expect(admin.writesOf('changeRole', target)).toHaveLength(1);
    expect(succeededOn('ADMIN_ACCOUNT_ROLE_CHANGED', target)).toHaveLength(1);
    // 같은 계정이 다른 본문을 보내면 지금처럼 422다(범위 안의 재사용)
    const diff = await send('PUT', `/v1/ops/admin-accounts/${target}/role`, a, { role: 'partner_member', reason: '다른 요청' }, { 'if-match': '"2"', 'idempotency-key': key, 'x-reauth-token': token(a) });
    expect(diff.statusCode, diff.payload).toBe(422);
    expect(String(json(diff).type ?? '')).toMatch(/idempotency-key-reused$/);
    expect(admin.writesOf('changeRole', target)).toHaveLength(1);

    // 재초대·지정도 같은 계정의 재전송은 identity를 한 번만 부른다
    const reTarget = newId();
    admin.seed({ adminAccountId: reTarget, role: 'partner_admin', status: 'INVITE_EXPIRED', promoterId: PROMOTER });
    const reKey = randomUUID();
    const reBody = { reasonCode: 'RESEND', reason: '초대 메일 재발송' };
    for (let i = 0; i < 2; i += 1) {
      const r = await send('POST', `/v1/ops/admin-accounts/${reTarget}/invitation`, a, reBody, { 'idempotency-key': reKey, 'x-reauth-token': token(a) });
      expect(r.statusCode, r.payload).toBe(200);
    }
    expect(admin.writesOf('reinvite', reTarget)).toHaveLength(1);
    const c = actorOf('commander');
    const dsTarget = newId();
    admin.seed({ adminAccountId: dsTarget, role: 'commander', status: 'ACTIVE' });
    const dsKey = randomUUID();
    const dsBody = { kind: 'PSEUDONYM_HANDLER', basis: '가명정보 취급자 지정서' };
    const ds1 = await send('POST', `/v1/ops/admin-accounts/${dsTarget}/designations`, c, dsBody, { 'idempotency-key': dsKey, 'x-reauth-token': token(c) });
    const ds2 = await send('POST', `/v1/ops/admin-accounts/${dsTarget}/designations`, c, dsBody, { 'idempotency-key': dsKey, 'x-reauth-token': token(c) });
    expect(ds1.statusCode, ds1.payload).toBe(201);
    expect(ds2.statusCode, ds2.payload).toBe(201);
    expect(json(ds2)).toEqual(json(ds1));
    expect(admin.writesOf('designate', dsTarget)).toHaveLength(1);
  });

  test('BOT-152 ⑲-5 commander 역할 변경을 승인한 뒤 요청자 재전송은 같은 approvalId 202다', async () => {
    const requester = actorOf('commander');
    const approver = actorOf('commander');
    const target = newId();
    admin.seed({ adminAccountId: target, role: 'operator', status: 'ACTIVE', version: 1 });
    const key = randomUUID();
    const body = { role: 'commander', reason: '관제 책임자 승진' };
    const created = await send('PUT', `/v1/ops/admin-accounts/${target}/role`, requester, body, { 'if-match': '"1"', 'idempotency-key': key, 'x-reauth-token': token(requester) });
    expect(created.statusCode, created.payload).toBe(202);
    const approvalId = String(json(created).approvalId);
    expect(approvalId).toMatch(/^[0-9a-f-]{36}$/);
    const approved = await send('POST', `/v1/ops/approval-requests/${approvalId}/approvals`, approver, {}, { 'x-reauth-token': token(approver, 'APPROVAL') });
    expect(approved.statusCode, approved.payload).toBe(200);
    expect(admin.writesOf('changeRole', target)).toHaveLength(1);

    const replay = await send('PUT', `/v1/ops/admin-accounts/${target}/role`, requester, body, { 'if-match': '"1"', 'idempotency-key': key, 'x-reauth-token': token(requester) });
    expect(replay.statusCode, replay.payload).toBe(202);
    expect(json(replay).approvalId).toBe(approvalId);
    expect(admin.writesOf('changeRole', target)).toHaveLength(1);
    expect(audit.entries.filter((e) => e.recordId === target && e.recordType === 'ADMIN_ACCOUNT_ROLE_CHANGED' && e.record.payload.status === 'REQUESTED')).toHaveLength(1);
  });

  // RV-01: 승인 분기(REQUESTED + approvalId 기록)도 주인 대조를 한다. 다른 commander는 요청자의 승인 업무를 받지 않는다
  test('BOT-152 ⑲-6 commander 역할 변경을 다른 commander가 같은 키·같은 본문으로 보내면 승인 전·뒤 모두 요청자의 approvalId를 받지 않는다', async () => {
    const requester = actorOf('commander');
    const other = actorOf('commander');
    const approver = actorOf('commander');
    const target = newId();
    admin.seed({ adminAccountId: target, role: 'operator', status: 'ACTIVE', version: 1 });
    const key = randomUUID();
    const body = { role: 'commander', reason: '관제 책임자 승진' };
    const created = await send('PUT', `/v1/ops/admin-accounts/${target}/role`, requester, body, { 'if-match': '"1"', 'idempotency-key': key, 'x-reauth-token': token(requester) });
    expect(created.statusCode, created.payload).toBe(202);
    const approvalId = String(json(created).approvalId);

    // 승인 전: 제3자 commander의 같은 키·같은 본문은 따로 처리된다(요청자의 202를 돌려받지 않는다)
    const before = await send('PUT', `/v1/ops/admin-accounts/${target}/role`, other, body, { 'if-match': '"1"', 'idempotency-key': key, 'x-reauth-token': token(other) });
    expect(String(json(before).type ?? '')).not.toMatch(/idempotency-key-reused$/);
    expect(json(before).approvalId, '승인 전 다른 commander가 요청자의 승인 업무를 받았다').not.toBe(approvalId);

    const approved = await send('POST', `/v1/ops/approval-requests/${approvalId}/approvals`, approver, {}, { 'x-reauth-token': token(approver, 'APPROVAL') });
    expect(approved.statusCode, approved.payload).toBe(200);

    // 승인 뒤: 승인자가 같은 키·같은 본문을 보내도 요청자의 승인 업무가 아니다(판이 올라 412)
    const after = await send('PUT', `/v1/ops/admin-accounts/${target}/role`, approver, body, { 'if-match': '"1"', 'idempotency-key': key, 'x-reauth-token': token(approver) });
    expect(json(after).approvalId, '승인 뒤 승인자가 요청자의 승인 업무를 받았다').not.toBe(approvalId);
    expect(after.statusCode, after.payload).toBe(412);
    // 요청자 자신의 재전송은 그대로 같은 승인 업무다
    const replay = await send('PUT', `/v1/ops/admin-accounts/${target}/role`, requester, body, { 'if-match': '"1"', 'idempotency-key': key, 'x-reauth-token': token(requester) });
    expect(replay.statusCode, replay.payload).toBe(202);
    expect(json(replay).approvalId).toBe(approvalId);
  });

  // RV-03: 같은 계정이 다시 보내면 request_id가 같아야 identity가 처리 여부를 알아본다(ops가 SUCCEEDED를 남기지 못한 뒤의 재시도)
  test('BOT-152 ⑲-7 identity 장애 뒤 같은 계정의 같은 키 재전송은 같은 request_id이고 다른 계정의 것과는 다르다', async () => {
    const a = actorOf('operator');
    const b = actorOf('operator');
    const target = newId();
    admin.seed({ adminAccountId: target, role: 'partner_admin', status: 'INVITE_EXPIRED', promoterId: PROMOTER });
    const key = randomUUID();
    const body = { reasonCode: 'RESEND', reason: '초대 메일 재발송' };
    admin.fail = { method: 'reinvite', problem: new AdminAccountProblem('admin-account-unavailable', 503, '관리 계정 서비스에 닿지 못했습니다', 1) };
    const failed = await send('POST', `/v1/ops/admin-accounts/${target}/invitation`, a, body, { 'idempotency-key': key, 'x-reauth-token': token(a) });
    expect(failed.statusCode, failed.payload).toBe(503);
    expect(admin.fail).toBeUndefined();
    const retried = await send('POST', `/v1/ops/admin-accounts/${target}/invitation`, a, body, { 'idempotency-key': key, 'x-reauth-token': token(a) });
    expect(retried.statusCode, retried.payload).toBe(200);
    const other = await send('POST', `/v1/ops/admin-accounts/${target}/invitation`, b, body, { 'idempotency-key': key, 'x-reauth-token': token(b) });
    expect(other.statusCode, other.payload).toBe(200);

    const writes = admin.writesOf('reinvite', target);
    expect(writes.map((w) => w.actedBy)).toEqual([idOf(a), idOf(a), idOf(b)]);
    expect(writes[1]!.requestId, '같은 계정의 재시도가 다른 request_id라 identity가 앞 처리를 알아보지 못한다').toBe(writes[0]!.requestId);
    expect(writes[2]!.requestId).not.toBe(writes[0]!.requestId);
  });
});
