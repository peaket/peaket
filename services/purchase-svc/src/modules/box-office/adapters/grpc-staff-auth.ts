// 스캐너 가드(플랫폼 ScannerGuard)와 파트너 역할 가드가 묻는 곳: 등록 기기는 ticket-svc, 스태프 세션과 관리 역할은 identity-svc다.
// 다른 서비스(ticket-svc·payment-svc)의 같은 클라이언트와 판정이 같다. 답이 없으면 던지고, 가드가 503·401로 닫는다.
import { identityV1Identity, ticketV1Ticket } from '@peaket/contracts/proto';
import type { AdminAuthz, AdminAuthzPort, GrpcLbProfile, ScannerDeviceLookup, ScannerDeviceRecord, ScannerSessionAnswer, ScannerSessionCheck, ScannerStaffRole } from '@peaket/platform';
import { ServiceClient } from './grpc-client.js';

const DEADLINE_MS = 1_000;

export class GrpcScannerDevices implements ScannerDeviceLookup {
  readonly #client: ServiceClient;

  constructor(o: { address: string; profile?: GrpcLbProfile }) {
    this.#client = new ServiceClient({ ...o, descriptor: ticketV1Ticket, service: 'peaket.ticket.v1.ScannerDeviceLookupService', dependency: 'ticket-svc', timeoutCapMs: DEADLINE_MS });
  }

  async byThumbprint(jkt: string): Promise<ScannerDeviceRecord | null> {
    const r = await this.#client.call('GetScannerDeviceByCredential', { credential_type: 'SCANNER_CREDENTIAL_TYPE_DEVICE_KEY', credential_thumbprint: Buffer.from(jkt, 'base64url') });
    if (r.found !== true) return null;
    const status = String(r.status ?? '').replace(/^SCANNER_DEVICE_STATUS_/, '');
    if (status !== 'ACTIVE' && status !== 'REVOKED' && status !== 'RETIRED') throw new Error(`모르는 기기 상태 ${status}`);
    return { deviceId: String(r.device_id), status, promoterId: String(r.promoter_id), credentialType: 'DEVICE_KEY' };
  }

  close(): void {
    this.#client.close();
  }
}

const STAFF_ROLE_OF: Readonly<Record<string, ScannerStaffRole>> = { STAFF_ROLE_GATE_STAFF: 'gate_staff', STAFF_ROLE_GATE_LEAD: 'gate_lead', STAFF_ROLE_BOX_OFFICE: 'box_office' };

export class GrpcScannerSessions implements ScannerSessionCheck {
  readonly #client: ServiceClient;

  constructor(o: { address: string; profile?: GrpcLbProfile }) {
    this.#client = new ServiceClient({ ...o, descriptor: identityV1Identity, service: 'peaket.identity.v1.ScannerSessionCheckService', dependency: 'identity-svc', timeoutCapMs: DEADLINE_MS });
  }

  async check(q: { scannerSessionId: string; deviceId: string }, opts?: { timeoutMs: number }): Promise<ScannerSessionAnswer> {
    const r = await this.#client.call('CheckScannerSession', { scanner_session_id: q.scannerSessionId, device_id: q.deviceId }, opts?.timeoutMs);
    const role = STAFF_ROLE_OF[String(r.role)];
    const text = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);
    const atMs = (v: unknown): number | undefined => (typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? v : undefined);
    const [eventId, assignmentId, accountId, validFromMs, validUntilMs] = [text(r.event_id), text(r.assignment_id), text(r.account_id), atMs(r.valid_from_ms), atMs(r.valid_until_ms)];
    return {
      valid: r.valid === true,
      ...(role ? { role } : {}),
      ...(eventId ? { eventId } : {}),
      ...(assignmentId ? { assignmentId } : {}),
      ...(accountId ? { accountId } : {}),
      ...(validFromMs !== undefined ? { validFromMs } : {}),
      ...(validUntilMs !== undefined ? { validUntilMs } : {}),
      proxy: r.proxy === true,
    };
  }

  close(): void {
    this.#client.close();
  }
}

export class GrpcAdminAuthz implements AdminAuthzPort {
  readonly #client: ServiceClient;

  constructor(o: { address: string; profile?: GrpcLbProfile }) {
    this.#client = new ServiceClient({ ...o, descriptor: identityV1Identity, service: 'peaket.identity.v1.AdminAuthzService', dependency: 'identity-svc', timeoutCapMs: DEADLINE_MS });
  }

  async getAdminAuthz(q: { adminAccountId: string; sessionId: string }, opts?: { timeoutMs: number }): Promise<AdminAuthz> {
    const r = await this.#client.call('GetAdminAuthz', { admin_account_id: q.adminAccountId, session_id: q.sessionId }, opts?.timeoutMs);
    return { valid: r.valid === true, role: typeof r.role === 'string' ? r.role : '', ...(typeof r.tenant_id === 'string' && r.tenant_id !== '' ? { tenantId: r.tenant_id } : {}) };
  }

  close(): void {
    this.#client.close();
  }
}
