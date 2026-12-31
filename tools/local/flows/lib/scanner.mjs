// 공연장 입구의 스캐너: 기기 등록(관제) → 배치(파트너) → 스태프 초대와 로그인 승인 → 회차 목록 받기 → QR 판정 → 기록 올리기.
// 판정과 기록은 스캐너 앱의 코드를 그대로 부른다. 저장소만 메모리다.
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { packageStateOf } from '../../../../apps/scanner/src/entities/event-package/model/package-state.ts';
import { MemoryPackageStore } from '../../../../apps/scanner/src/entities/event-package/model/package-store.ts';
import { MemoryScanQueue } from '../../../../apps/scanner/src/entities/scan-record/model/scan-queue.ts';
import { runScan } from '../../../../apps/scanner/src/features/ticket-scan/model/scan-flow.ts';
import { dpopProof, newDeviceKey } from '../../demo-proofs.mjs';
import { claimsOf, createStaffAccount } from './fan.mjs';
import { Client } from './http.mjs';
import { URLS } from './stage.mjs';
import { waitFor, waitUntilTime } from './wait.mjs';

/** 스캐너 앱이 승인됐는지 묻는 간격. 서버가 이보다 자주 묻지 못하게 한다 */
const APPROVAL_POLL_MS = 5_500;

/** 기기 열쇠로 증명을 붙이는 요청. 서버는 스캐너 화면이 부른 주소(3003)로 증명을 견준다 */
class DeviceClient {
  #http = new Client({ base: URLS.scannerApi, origin: URLS.scannerWeb });
  #key;
  accessToken;

  constructor(key) {
    this.#key = key;
  }

  call(step, request, o = {}) {
    const [method, path] = request.split(' ');
    const proof = dpopProof(this.#key, method, `${URLS.scannerWeb}${path.split('?')[0]}`, this.accessToken);
    return this.#http.call(step, request, { ...o, headers: { ...o.headers, dpop: proof, ...(this.accessToken === undefined ? {} : { authorization: `DPoP ${this.accessToken}` }) } });
  }
}

/** 관제에서 새 기기를 등록하고, 기기에서 등록 코드로 자기 열쇠를 묶는다. ops는 sujin(총괄) */
export async function registerDevice(ops, promoterId) {
  const name = `흐름 시험 ${randomBytes(3).toString('hex')}`;
  const { body } = await ops.client.call('스캐너 기기 등록', 'POST /v1/ops/scanner-devices', { body: { name, promoterId } });
  const client = new DeviceClient(newDeviceKey());
  await client.call('스캐너 기기 열쇠 묶기', 'POST /v1/scanner/device-enrollments', { body: { code: body.enrollmentCode }, expected: [201] });
  return { deviceId: body.deviceId, name, client };
}

/** 다 쓴 시험 기기를 폐기한다. 파트너의 기기 목록에 쓸 수 있는 기기로 남지 않게 한다 */
export const revokeDevice = (ops, device) => ops.client.call('스캐너 기기 폐기', `POST /v1/ops/scanner-devices/${device.deviceId}/revocation`, { body: { reason: '흐름 시험이 끝남' } });

export const placeDevice = (partner, eventId, device, gateZone, mode = 'IN') =>
  partner.client.call('스캐너 배치', `PUT /v1/partner/events/${eventId}/device-placements/${device.deviceId}`, { headers: { 'if-match': '"0"' }, body: { gateZone, mode } });

/** 초대 메일의 링크에서 토큰을 꺼낸다. 로컬 서버는 메일을 보내지 않고 파일에 남긴다 */
function inviteTokenOf(stage, email, eventId) {
  const file = `${stage.env('identity').PEAKET_STAFF_MAIL_DIR}/staff-invite-mail.jsonl`;
  const mail = readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)).findLast((m) => m.to === email && m.eventId === eventId);
  return mail === undefined ? undefined : new URLSearchParams(new URL(mail.link).hash.slice(1)).get('token');
}

/**
 * 파트너가 초대하고, 새 스태프 계정이 본인확인을 마친 뒤 수락한다
 * @param {'gate_staff' | 'gate_lead' | 'box_office'} role
 */
export async function hireStaff(stage, partner, eventId, role = 'gate_staff') {
  const staff = await createStaffAccount(stage, role);
  await partner.client.call('스태프 초대', `POST /v1/partner/events/${eventId}/staff-invitations`, { body: { invitations: [{ email: staff.person.email, role }] } });
  const inviteToken = await waitFor('스태프 초대 메일', async () => inviteTokenOf(stage, staff.person.email, eventId), { timeoutMs: 30_000 });
  const { body: invitation } = await staff.client.call('초대 내용', 'POST /v1/staff-invitation-lookups', { body: { inviteToken } });
  await staff.client.call('초대 수락', 'POST /v1/staff-invitation-acceptances', {
    body: { inviteToken, consentCollection: true, consentProvision: true, consentVersion: invitation.consents.consentVersion },
  });
  return staff;
}

/** 스캐너에 뜬 코드를 스태프가 자기 휴대폰에서 승인해 로그인한다 */
export async function signInDevice(device, staff, eventId) {
  const { body: started } = await device.client.call('스캐너 로그인 시작', 'POST /v1/scanner/device-authorizations', { body: {} });
  const { body: found } = await staff.client.call('승인할 스캐너 보기', 'POST /v1/device-approval-lookups', { body: { userCode: started.userCode } });
  const assignment = found.assignments.find((a) => a.eventId === eventId);
  if (assignment === undefined) throw new Error('스태프에게 이 회차의 배정이 없습니다');
  await staff.client.call('스캐너 로그인 승인', 'POST /v1/device-approvals', { body: { userCode: started.userCode, decision: 'APPROVE', assignmentId: assignment.assignmentId } });
  device.client.accessToken = await waitFor(
    '스캐너 로그인',
    async () => (await device.client.call('스캐너 로그인', 'POST /v1/scanner/token', { body: { deviceCode: started.deviceCode }, expected: [200, 400] })).body.access_token,
    { everyMs: APPROVAL_POLL_MS },
  );
}

/** 목록 받기의 횟수 제한이 풀리기를 기다리는 시간 */
const PACKAGE_WAIT_MS = 3 * 60_000;

/** 근무 중인 스캐너. 목록을 받고, QR을 판정하고, 기록을 올린다 */
export class ScannerShift {
  #device;
  #eventId;
  #store = new MemoryPackageStore();
  #queue = new MemoryScanQueue();
  #placement;
  state;

  constructor(device, eventId) {
    this.#device = device;
    this.#eventId = eventId;
  }

  /** 회차 목록을 처음부터 받는다. 다시 부르면 이 기기가 찍은 입장 기록은 남기고 목록만 새로 받는다 */
  async loadPackage() {
    this.#placement ??= (await this.#device.client.call('근무 준비', 'GET /v1/scanner/shift')).body.placement;
    const body = await waitFor('회차 목록', () => this.#fetchPackage(), { timeoutMs: PACKAGE_WAIT_MS });
    this.state = packageStateOf(body, this.#placement, this.state?.entries);
    return this.state;
  }

  /** 너무 자주 받아 거절되면(429) 스캐너처럼 서버가 말한 만큼 쉰다 */
  async #fetchPackage() {
    const { status, body, headers } = await this.#device.client.call('회차 목록', `GET /v1/scanner/events/${this.#eventId}/package`, { expected: [200, 429] });
    if (status === 200) return body;
    await waitUntilTime(Date.now() + Number(headers.get('retry-after') ?? 1) * 1_000);
    return undefined;
  }

  /** QR 글자 하나를 판정한다. 스캐너 화면이 보일 결과를 돌려준다 */
  async scan(raw, nowMs = Date.now()) {
    const scannerSessionId = claimsOf(this.#device.client.accessToken).sid;
    const { outcome, state } = await runScan({ state: this.state, store: this.#store, queue: this.#queue, nowMs, clockOffsetMs: 0, scannerSessionId, raw });
    this.state = state;
    return outcome;
  }

  /** 쌓인 기록을 올리고 서버의 답을 돌려준다 */
  async upload() {
    const records = await this.#queue.due(Date.now(), 500);
    const { body } = await this.#device.client.call('스캔 기록 올리기', 'POST /v1/scanner/scans', { body: records.map((r) => JSON.parse(r.payload)) });
    for (const id of body.acceptedIds) await this.#queue.ack(id);
    return { ...body, sentIds: records.map((r) => r.id) };
  }
}
