// 공용 대역의 답이 계약 스키마로 읽히고 계약에 없는 칸이 없는지(ADR-0634 결정 4). 파트너 대역은 ../reflow/partner-pages.test.mjs가 본다.
// 계약의 응답 스키마에는 선택 칸이 많아 읽히는 것만으로는 이름이 어긋난 칸을 놓친다. 그래서 읽은 값이 준 값과 같은지까지 본다
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HOME_PAGE, HOME_TODO } from '../budgets/partner-home.mjs';
import { otherDevice } from './admission-devices.mjs';
import { eventSummary, walletTicket } from './fan-api.mjs';
import { opsSession } from './ops-api.mjs';
import { readiness } from './ops-widgets.mjs';
import { changesBody, packageBody, packagedTicket, shiftBody, uploadedBody } from './scanner-api.mjs';

const contract = (name) => import(`../../../packages/contracts/src/gen/openapi/${name}.ts`);
const EVENT = '0190f3a1-7c2e-7a00-8000-0000000f5481';
const DEVICE = '0190f3a1-7c2e-7a00-8000-0000000f5482';
const TICKET = '0190f3a1-7c2e-7a00-8b2a-6c1d5e7f5401';
const KEY = { keyId: 'AAAAAAAAAAA', publicKey: 'A'.repeat(44) };

/** 계약으로 읽히고, 계약에 없는 칸을 지어내지 않았다 */
function assertContract(schema, body, name) {
  const read = schema.safeParse(body);
  assert.ok(read.success, `${name}: ${read.error?.message}`);
  assert.deepEqual(read.data, body, `${name}에 계약에 없는 칸이 있다`);
}

test('ADR-0634 스캐너 대역의 근무 준비·회차 목록·변경분·업로드 답은 계약 모양이다', async () => {
  const c = await contract('scanner');
  const placement = { gateZone: '동문', mode: 'IN', version: 3 };
  const iso = '2026-10-25T09:00:00.000Z';
  assertContract(c.GetScannerShiftResponse, shiftBody({ eventId: EVENT, device: { deviceId: DEVICE, name: '동문-01' }, placement, endsAt: iso }), '근무 준비');
  assertContract(c.GetScannerEventPackageResponse, packageBody({ eventId: EVENT, tickets: [packagedTicket(TICKET, KEY, { seatLabel: 'R구역 12열 8번' })], minAppVersion: '1.0.0' }), '회차 목록');
  assertContract(c.GetScannerEventChangesResponse, changesBody({ eventId: EVENT, changes: [], lastSeq: 10 }), '변경분');
  assertContract(c.CreateScannerScanResponse, uploadedBody([{ id: TICKET }]), '업로드');
});

// 위젯 값은 계약의 응답 스키마가 느슨해(모르는 칸을 모두 받는다) 여기서 보지 않는다. 필수 칸은 ../console-soak/ops-stream.test.mjs가 openapi로 본다
test('ADR-0634 관제 대역의 내 세션·준비 점검은 계약 모양이다', async () => {
  const c = await contract('ops');
  assertContract(c.GetMyOpsAuthSessionResponse, opsSession(), '내 세션');
  assertContract(c.GetOpsEventReadinessResponse, readiness, '준비 점검');
});

test('ADR-0634 월렛 대역의 표 목록·회차 요약·입장 기기는 계약 모양이다', async () => {
  const [tickets, catalog] = await Promise.all([contract('tickets'), contract('catalog')]);
  assertContract(tickets.ListTicketsResponse, { items: [walletTicket({ ticketId: TICKET, eventId: EVENT })], nextCursor: null }, '표 목록');
  assertContract(tickets.ListAdmissionDevicesResponse, { items: [otherDevice('Safari · iPhone')] }, '입장 기기');
  assertContract(catalog.GetEventResponse, eventSummary({ eventId: EVENT, title: 'LUMEN' }), '회차 요약');
});

test('ADR-0634 측정용 파트너 홈의 공연 목록·할 일은 계약 모양이다', async () => {
  const c = await contract('partner');
  assertContract(c.ListPartnerProductionsResponse, HOME_PAGE, '공연 목록');
  assertContract(c.GetPartnerTodoSummaryResponse, HOME_TODO, '할 일');
});
