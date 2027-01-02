// 스캐너 API 클라이언트(SCR-033·SCR-035, offline-gate §6.1·§6.2·§6.5).
// - 스태프 토큰은 `Authorization: DPoP <토큰>`, 증명은 `DPoP` 헤더다(RFC 9449). 토큰이 없으면 기기 증명만 보낸다(ath 없음).
// - 교차 출처라 자격 증명(쿠키·인증서)을 싣지 않는다(`credentials: 'omit'`, ADR-0065 결정 10).
// - 서버 Problem(type·title)을 ScannerApiError로 옮기고, 401의 WWW-Authenticate error를 authError로 싣는다.
// - Node 시험(node --test)이 그대로 읽는 파일이다: 매개변수 속성 없이, 상대 가져오기는 .ts 확장자로 쓴다.
import { dpopProof, type DpopKey } from './dpop.ts';

export interface ScannerShiftResponse {
  serverTime: string;
  eventId: string;
  /** 공연 제목과 시작. 서버가 회차 정보를 읽지 못하면 없다 */
  eventTitle?: string;
  eventStartsAt?: string;
  reentryAllowed: boolean;
  placement: { gateZone: string; mode: 'IN' | 'OUT'; version?: number };
  packageSeq: number;
  role: 'gate_staff' | 'gate_lead';
  proxy: boolean;
  device: { deviceId: string; name: string; status: 'ACTIVE' | 'REVOKED' | 'RETIRED'; credentialType: 'DEVICE_KEY' | 'MTLS_CERT'; enrolled: boolean; lastSeenAt?: string; mtls: boolean };
  assignment: { assignmentId: string; role: 'gate_staff' | 'gate_lead'; validFrom: string; validUntil: string; proxy: boolean };
  eventWindows?: { salesOpensAt?: string; salesEndsAt?: string; entryOpensAt?: string; entryClosesAt?: string; endsAt?: string };
  package: { seq: number; issuedAt: string; maxOfflineMs: number; reportedAt?: string; ageMs?: number; reportedPackageSeq?: number; clockOffsetMs?: number; pendingUploads?: number; stale: boolean };
  versionVector: ScannerVersionVector;
  auth: { deviceProof: 'DPOP' | 'MTLS'; staffSession: boolean; confirmation: 'jkt' | 'x5t#S256' };
}

export interface ScannerVersionVector {
  eventId: string;
  seq: number;
  ticketSeq: number;
  keySeq: number;
  policySeq: number;
  placementSeq: number;
  flagSeq: number;
  issuedAt: string;
  maxOfflineMs: number;
}

export interface ScannerPackageTicket {
  ticketId: string;
  gateZone: string;
  seatLabel: string;
  /** 초대권이면 참(ADR-0712) */
  invitation?: boolean;
  status: string;
  keys: { keyId: string; publicKey: string }[];
  /** 온라인 표를 종이로 바꿨을 때만. 이보다 앞서 뽑은 종이는 받지 않는다(ADR-0708) */
  paperValidFrom?: string;
  scanState?: { lastDirection: 'IN' | 'OUT'; lastAt: string; lastDeviceName?: string; lastGateZone?: string };
}

export interface ScannerPackageResponse {
  eventId: string;
  reentryAllowed: boolean;
  gateZones: string[];
  serverTime: string;
  tickets: ScannerPackageTicket[];
  /** 매표소 종이 표의 QR(v2)을 확인할 공개키(ADR-0648). 옛 서버의 답에는 없다 */
  paperKeys?: { keyId: string; publicKey: string }[];
  revokedKeyIds: string[];
  lastSeq: number;
  versionVector: ScannerVersionVector;
  minAppVersion?: string;
}

export interface ScannerStaleDevice {
  deviceId: string;
  deviceName: string;
  gateZone: string;
  lastChangesAt: string;
  ageMs: number;
  thresholdMs: number;
}

export interface ScannerChangesResponse {
  changes: { seq: number; kind: string; payload: Record<string, unknown> }[];
  lastSeq: number;
  hasMore: boolean;
  versionVector: ScannerVersionVector;
  minAppVersion?: string;
  /** gate_lead에게만 있는 같은 구역 지연 기기(offline-gate §7.2) */
  staleDevices?: ScannerStaleDevice[];
}

export interface GateFlagView {
  flagId: string;
  ticketId: string;
  seatLabel: string;
  gateZone: string;
  kind: string;
  awareness: string;
  status: string;
  createdAt: string;
}

export interface GateStatusDeviceView {
  deviceId: string;
  name: string;
  placement?: { gateZone: string; mode: 'IN' | 'OUT'; version?: number };
  ready: boolean;
  packageSeq?: number;
  lastSyncAt?: string;
  pendingUploads: number;
  staffLoggedIn?: boolean;
}
export interface GateStatusView {
  /** 요청한 이 스캐너. 옛 서버의 답에는 없다 */
  selfDeviceId?: string;
  devices: GateStatusDeviceView[];
  /** 게이트 구역마다 입장할 수 있는 티켓 수. 옛 서버의 답에는 없다 */
  ticketsByZone?: Record<string, number>;
  entriesByZone: Record<string, number>;
  rejectsByReason: Record<string, number>;
  openFlags: number;
  boothCount: number;
  overrideCount: number;
  entryClosedAt?: string;
}
export interface OverridePassView {
  scanId: string;
  at: string;
  ticketId: string;
  seatLabel: string;
  reason: string;
  note?: string;
  reviewStatus: 'WAITING' | 'OK' | 'SUSPECT' | 'UNDETERMINED';
}

/** 매표소가 아직 열리지 않는 까닭(openapi BoxOffice.blockers, ADR-0648) */
export type BoxOfficeBlocker = 'ONLINE_SALE_OPEN' | 'TOO_EARLY' | 'FAN_HOLDS_LEFT' | 'ORDERS_IN_PROGRESS' | 'SALE_STOPPED' | 'EVENT_STARTED' | 'PAYMENT_UNAVAILABLE';
export interface BoxOfficeInfo {
  eventId: string;
  status: 'DISABLED' | 'READY' | 'OPEN' | 'CLOSED';
  eventTitle?: string;
  /** 종이 표에 찍을 판매자 상호 */
  sellerName?: string;
  opensAt: string;
  /** 공연 시작 */
  closesAt: string;
  maxSeatsPerSale: number;
  unsettledCount: number;
  blockers?: BoxOfficeBlocker[];
}
export interface BoxOfficeSeat {
  seatId: string;
  label: string;
  tierName: string;
  price: number;
  /** 시야 제한 좌석에만 있다 */
  restrictedView?: boolean;
}
export interface WalkupSale {
  saleId: string;
  eventId: string;
  status: 'HELD' | 'COLLECTING' | 'SOLD' | 'RELEASED' | 'CANCELED';
  seats: BoxOfficeSeat[];
  amount: number;
  createdAt: string;
  holdExpiresAt?: string;
  soldAt?: string;
  printedAt?: string;
  ticketsReady?: boolean;
  mine: boolean;
  stopRequested: boolean;
  /** 결제 중일 때만. 단말기가 마지막으로 카드를 거절한 시각 */
  cardDeclinedAt?: string;
  cancellable: boolean;
  /** 고객 사정으로 지금 취소하면 돌려줄 금액. 현장 책임자에게만 온다 */
  customerRefund?: { amount: number; postponed: boolean };
  refundAmount?: number;
  refundStatus?: 'PENDING' | 'DONE' | 'FAILED';
}
/** 종이 표 한 장에 찍을 값. qr은 화면과 종이에만 쓰고 저장하거나 기록하지 않는다 */
export interface PaperTicket {
  ticketId: string;
  seatLabel: string;
  tierName: string;
  price: number;
  gateZone: string;
  /** 시야 제한 좌석에만 있다 */
  restrictedView?: boolean;
  qr: string;
}
/** 현장에서 종이 표로 줄 초대권(ADR-0712). 이름은 서버가 가려서 준다 */
export interface ScannerInvitation {
  invitationId: string;
  /** '홍*동' */
  recipientMasked: string;
  recipientPhoneLast4?: string;
  seatLabel: string;
  tierName: string;
  /** 표가 만들어져 뽑을 수 있는가 */
  ready: boolean;
  /** 처음 인쇄를 마친 시각. 그 뒤에는 현장 책임자만 다시 뽑는다 */
  printedAt?: string;
}
/** 예매를 찾고 예매자를 견주는 값(ADR-0708). 화면이 떠 있는 동안만 메모리에 둔다 */
export interface BookerClaim {
  bookingNumber: string;
  name: string;
  phoneLast4: string;
}
/** 종이로 바꿀 수 있는지 보이는 표 한 장. state는 서버가 늘릴 수 있다 */
export interface PaperExchangeTicket {
  ticketId: string;
  seatLabel: string;
  gateZone: string;
  state: string;
}
export type WalkupCancelReason = 'MISTAKE' | 'CUSTOMER';
export type TicketReissueReason = 'LOST' | 'DAMAGED' | 'PRINT_FAILED';

/** openapi ScanEvent와 같은 모양(업로드 본문). 스캐너 앱이 큐에 싣는 값이다 */
export interface ScanEventBody {
  id: string;
  eventId: string;
  ticketId: string;
  scannerSessionId: string;
  direction: 'IN' | 'OUT';
  method: 'QR' | 'OVERRIDE' | 'VERIFY';
  result: 'PASS' | 'REJECT' | 'CHECK';
  reason?: string;
  overrideNote?: string;
  gateZone?: string;
  keyId?: string;
  qrTimestamp?: string;
  paperTicket?: 'LISTED' | 'UNLISTED';
  scannedAtDevice: string;
  clockOffsetMs?: number;
  knownSeq: number;
  deviceSeq: number;
  versionVector?: ScannerVersionVector;
}

export type ScannerAuthError = 'invalid_token' | 'invalid_dpop_proof';

export class ScannerApiError extends Error {
  readonly status: number;
  readonly type: string;
  readonly title: string;
  /** 401의 WWW-Authenticate(DPoP) error. 없으면 undefined */
  readonly authError?: ScannerAuthError;
  /** 429·503의 Retry-After(초). 없거나 숫자가 아니면 undefined */
  readonly retryAfterSec?: number;

  constructor(status: number, type: string, title: string, authError?: ScannerAuthError, retryAfterSec?: number) {
    super(title || `스캐너 API 오류 ${status}`);
    this.name = 'ScannerApiError';
    this.status = status;
    this.type = type;
    this.title = title;
    if (authError !== undefined) this.authError = authError;
    if (retryAfterSec !== undefined) this.retryAfterSec = retryAfterSec;
  }
}

/** Retry-After 머리의 초. 날짜 꼴은 쓰지 않으므로 읽지 않는다 */
export function retryAfterSecOf(header: string | null): number | undefined {
  return header !== null && /^\d+$/.test(header.trim()) ? Number(header) : undefined;
}

/**
 * 요청의 시간 제한 [가정]. 본문을 다 읽을 때까지 센다. 지나면 fetch가 연결 끊김처럼 거절되고(ScannerApiError가 아니다),
 * 그 요청이 쥔 업로드 잠금과 근무 준비도 풀린다.
 */
export const REQUEST_TIMEOUT_MS = 10_000;
const UPLOAD_TIMEOUT_MS = 20_000;
const PACKAGE_TIMEOUT_MS = 30_000;

const FLAG_PAGE_SIZE = 100;
const FLAG_MAX_PAGES = 5;

function authErrorOf(header: string | null): ScannerAuthError | undefined {
  if (!header) return undefined;
  const m = /\berror="([^"]*)"/.exec(header);
  if (!m) return undefined;
  return m[1] === 'invalid_token' || m[1] === 'invalid_dpop_proof' ? m[1] : undefined;
}

export interface ScannerApiOptions {
  origin: string;
  key: DpopKey;
  /** 없으면 Authorization 머리를 싣지 않고 증명에 ath도 넣지 않는다(해제·만료 뒤 업로드) */
  token?: string;
  fetch?: typeof fetch;
  now?: () => number;
}

export class ScannerApi {
  readonly #origin: string;
  readonly #fetch: typeof fetch;
  readonly #now: () => number;
  readonly #token: string | undefined;
  readonly #key: DpopKey;

  constructor(o: ScannerApiOptions) {
    this.#origin = o.origin.replace(/\/+$/, '');
    this.#fetch = o.fetch ?? globalThis.fetch.bind(globalThis);
    this.#now = o.now ?? Date.now;
    this.#token = o.token;
    this.#key = o.key;
  }

  shift(): Promise<ScannerShiftResponse> {
    return this.#json<ScannerShiftResponse>('GET', '/v1/scanner/shift');
  }

  async readiness(body: { packageSeq: number; clockOffsetMs: number; pendingUploads: number }): Promise<void> {
    await this.#send('PUT', '/v1/scanner/shift/readiness', body);
  }

  package(eventId: string): Promise<ScannerPackageResponse> {
    return this.#json<ScannerPackageResponse>('GET', `/v1/scanner/events/${encodeURIComponent(eventId)}/package`, undefined, PACKAGE_TIMEOUT_MS);
  }

  changes(eventId: string, after: number, limit?: number): Promise<ScannerChangesResponse> {
    const q = new URLSearchParams({ after: String(after) });
    if (limit !== undefined) q.set('limit', String(limit));
    return this.#json<ScannerChangesResponse>('GET', `/v1/scanner/events/${encodeURIComponent(eventId)}/changes?${q.toString()}`);
  }

  /** 이상 표시를 다음 쪽까지 이어 받는다(100건씩 5쪽 상한) */
  async flags(eventId: string): Promise<GateFlagView[]> {
    const items: GateFlagView[] = [];
    let cursor: string | undefined;
    for (let pageNo = 0; pageNo < FLAG_MAX_PAGES; pageNo++) {
      const q = new URLSearchParams({ limit: String(FLAG_PAGE_SIZE), ...(cursor !== undefined ? { cursor } : {}) });
      const page = await this.#json<{ items?: GateFlagView[]; nextCursor?: string | null }>('GET', `/v1/scanner/events/${encodeURIComponent(eventId)}/flags?${q.toString()}`);
      items.push(...(page.items ?? []));
      if (!page.nextCursor) break;
      cursor = page.nextCursor;
    }
    return items;
  }

  async uploadScans(scans: readonly Record<string, unknown>[]): Promise<{ acceptedIds: string[]; resyncRequired: boolean; staleIds: string[] }> {
    return this.#json('POST', '/v1/scanner/scans', scans, UPLOAD_TIMEOUT_MS);
  }

  /**
   * 큐 비움 보고(openapi putScannerEventQueueReport). 서버는 204 빈 본문이라 JSON을 읽지 않는다.
   * 답에 실린 서버 시각(Date 머리, ms)을 준다. 읽지 못하면 undefined다
   */
  async queueReport(eventId: string, pendingUploads: number): Promise<number | undefined> {
    const res = await this.#send('PUT', `/v1/scanner/queue-reports/${encodeURIComponent(eventId)}`, { pendingUploads });
    const serverMs = Date.parse(res.headers.get('date') ?? '');
    return Number.isFinite(serverMs) ? serverMs : undefined;
  }

  /** 기기에서 로그아웃. 서버의 스캐너 세션을 끝낸다. 이미 끝났어도 성공이다 */
  async endSession(sessionId: string): Promise<void> {
    await this.#send('DELETE', `/v1/scanner/sessions/${encodeURIComponent(sessionId)}`);
  }

  devices(eventId: string): Promise<GateStatusView> {
    return this.#json<GateStatusView>('GET', `/v1/scanner/events/${encodeURIComponent(eventId)}/devices`);
  }

  /** 기기 배치 바꾸기. If-Match는 내가 본 배치 판이고, 배치가 없던 기기는 0이다(그 사이 바뀌었으면 412) */
  async putPlacement(eventId: string, deviceId: string, placement: { gateZone: string; mode: 'IN' | 'OUT' }, version = 0): Promise<void> {
    await this.#send('PUT', `/v1/scanner/events/${encodeURIComponent(eventId)}/device-placements/${encodeURIComponent(deviceId)}`, placement, { headers: { 'if-match': `"${version}"` } });
  }

  async resolveFlag(flagId: string, status: 'OK' | 'SUSPECT' | 'UNDETERMINED', note?: string): Promise<void> {
    await this.#send('POST', `/v1/scanner/flags/${encodeURIComponent(flagId)}/resolution`, { status, ...(note !== undefined ? { note } : {}) });
  }

  boothAuthorization(boothCode: string): Promise<{ ticketId: string; seatLabel: string; allowUntil: string }> {
    return this.#json('POST', '/v1/scanner/booth-authorizations', { boothCode });
  }

  overridePasses(eventId: string): Promise<{ items: OverridePassView[] }> {
    return this.#json('GET', `/v1/scanner/events/${encodeURIComponent(eventId)}/override-passes`);
  }

  // ---- 매표소(ADR-0648). 회차는 서버가 스태프 토큰에서 읽는다 ----

  boxOffice(eventId: string): Promise<BoxOfficeInfo> {
    return this.#json('GET', `/v1/scanner/box-offices/${encodeURIComponent(eventId)}`);
  }

  setBoxOffice(eventId: string, status: 'OPEN' | 'CLOSED'): Promise<BoxOfficeInfo> {
    return this.#json('PUT', `/v1/scanner/box-offices/${encodeURIComponent(eventId)}`, { status });
  }

  async boxOfficeSeats(eventId: string): Promise<BoxOfficeSeat[]> {
    return (await this.#json<{ items: BoxOfficeSeat[] }>('GET', `/v1/scanner/box-offices/${encodeURIComponent(eventId)}/seats`)).items;
  }

  async walkupSales(): Promise<WalkupSale[]> {
    return (await this.#json<{ items: WalkupSale[] }>('GET', '/v1/scanner/walkup-sales')).items;
  }

  /** 좌석을 잡는다. 답을 잃으면 같은 키로 다시 보내야 두 번 잡히지 않는다 */
  async holdWalkupSeats(seatIds: readonly string[], idempotencyKey: string): Promise<WalkupSale> {
    const res = await this.#send('POST', '/v1/scanner/walkup-sales', { seatIds }, { headers: { 'idempotency-key': idempotencyKey } });
    return (await res.json()) as WalkupSale;
  }

  startWalkupPayment(saleId: string): Promise<WalkupSale> {
    return this.#walkupSale('PUT', saleId, '/payment');
  }

  /** 팔지 않고 그만둔다. 결제 중이면 서버가 결제사에 확인한 뒤에 좌석을 푼다 */
  stopWalkupSale(saleId: string): Promise<WalkupSale> {
    return this.#walkupSale('DELETE', saleId);
  }

  async paperTickets(saleId: string): Promise<PaperTicket[]> {
    return (await this.#json<{ items: PaperTicket[] }>('GET', `/v1/scanner/walkup-sales/${encodeURIComponent(saleId)}/tickets`)).items;
  }

  confirmTicketPrint(saleId: string): Promise<WalkupSale> {
    return this.#walkupSale('PUT', saleId, '/print-confirmation');
  }

  /** 옛 표를 무효로 하고 새 표를 받는다. 인쇄를 확인하기 전에 다시 부르면 같은 새 표가 온다 */
  async reissueTickets(saleId: string, reason: TicketReissueReason, idempotencyKey: string): Promise<PaperTicket[]> {
    const res = await this.#send('POST', `/v1/scanner/walkup-sales/${encodeURIComponent(saleId)}/ticket-reissues`, { reason }, { headers: { 'idempotency-key': idempotencyKey } });
    return ((await res.json()) as { items: PaperTicket[] }).items;
  }

  cancelWalkupSale(saleId: string, reason: WalkupCancelReason): Promise<WalkupSale> {
    return this.#walkupSale('PUT', saleId, '/cancellation', { reason, paperReturned: true });
  }

  // ---- 초대권(ADR-0712). 매표소 판매를 켜지 않은 회차에서도 준다 ----

  async invitations(): Promise<ScannerInvitation[]> {
    return (await this.#json<{ items: ScannerInvitation[] }>('GET', '/v1/scanner/invitations')).items;
  }
  /** 처음 인쇄를 마쳤다고 확인하기 전까지만 준다 */
  async invitationTickets(invitationId: string): Promise<PaperTicket[]> {
    return (await this.#json<{ items: PaperTicket[] }>('GET', `/v1/scanner/invitations/${encodeURIComponent(invitationId)}/tickets`)).items;
  }
  confirmInvitationPrint(invitationId: string): Promise<ScannerInvitation> {
    return this.#json('PUT', `/v1/scanner/invitations/${encodeURIComponent(invitationId)}/print-confirmation`);
  }
  /** 옛 표를 무효로 하고 새 표를 받는다. 인쇄를 확인하기 전에 다시 부르면 같은 새 표가 온다 */
  async reissueInvitation(invitationId: string, reason: TicketReissueReason): Promise<PaperTicket[]> {
    return (await this.#json<{ items: PaperTicket[] }>('POST', `/v1/scanner/invitations/${encodeURIComponent(invitationId)}/ticket-reissues`, { reason })).items;
  }

  // ---- 휴대폰을 못 쓰는 온라인 예매자에게 종이 표 주기(ADR-0708) ----

  /** 맞지 않으면 booker-not-matched, 여러 번 틀리면 booker-check-limited로 던진다 */
  async findBooking(booker: BookerClaim): Promise<PaperExchangeTicket[]> {
    return (await this.#json<{ items: PaperExchangeTicket[] }>('POST', '/v1/scanner/paper-exchange/lookups', { booker })).items;
  }

  /** 고른 표를 종이로 바꾼다. reissueReason이 있으면 이미 뽑은 종이를 새 종이로 바꾼다(현장 책임자) */
  async exchangeForPaper(q: { booker: BookerClaim; ticketIds: readonly string[]; reissueReason?: TicketReissueReason; idempotencyKey: string }): Promise<PaperTicket[]> {
    const { booker, ticketIds, reissueReason } = q;
    const path = reissueReason === undefined ? '' : '/reissues';
    const body = { booker, ticketIds, idChecked: true, ...(reissueReason === undefined ? {} : { reason: reissueReason }) };
    const res = await this.#send('POST', `/v1/scanner/paper-exchange${path}`, body, { headers: { 'idempotency-key': q.idempotencyKey } });
    return ((await res.json()) as { items: PaperTicket[] }).items;
  }

  async confirmExchangedPrint(ticketIds: readonly string[]): Promise<void> {
    await this.#send('PUT', '/v1/scanner/paper-exchange/print-confirmation', { ticketIds });
  }

  #walkupSale(method: string, saleId: string, action = '', body?: unknown): Promise<WalkupSale> {
    return this.#json(method, `/v1/scanner/walkup-sales/${encodeURIComponent(saleId)}${action}`, body);
  }

  async #json<T>(method: string, path: string, body?: unknown, timeoutMs?: number): Promise<T> {
    const res = await this.#send(method, path, body, { timeoutMs });
    return (await res.json()) as T;
  }

  async #send(method: string, path: string, body?: unknown, o: { headers?: Record<string, string>; timeoutMs?: number } = {}): Promise<Response> {
    const url = `${this.#origin}${path}`;
    const token = this.#token;
    const proof = await dpopProof({ key: this.#key, method, url, ...(token !== undefined ? { token } : {}), nowMs: this.#now() });
    const headers: Record<string, string> = {
      dpop: proof,
      accept: 'application/json',
      ...o.headers,
    };
    if (token !== undefined) headers.authorization = `DPoP ${token}`;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await this.#fetch(url, {
      method,
      headers,
      credentials: 'omit',
      signal: AbortSignal.timeout(o.timeoutMs ?? REQUEST_TIMEOUT_MS),
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    if (res.ok) return res;
    let type = 'about:blank';
    let title = `스캐너 API 오류 ${res.status}`;
    try {
      const p = (await res.json()) as { type?: string; title?: string };
      if (typeof p.type === 'string') type = p.type.replace(/^https:\/\/peaket\.example\/problems\//, '');
      if (typeof p.title === 'string') title = p.title;
    } catch (error) {
      // 본문이 Problem이 아니면 상태만 남긴다. 본문을 읽다 끊기거나 시간이 지난 것은 답을 받지 못한 것이다
      if (!(error instanceof SyntaxError)) throw error;
    }
    const auth = authErrorOf(res.headers.get('www-authenticate'));
    throw new ScannerApiError(res.status, type, title, auth, retryAfterSecOf(res.headers.get('retry-after')));
  }
}
