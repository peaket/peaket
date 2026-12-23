// identity-svc SessionService gRPC 클라이언트(docs/api/proto/peaket/identity/v1/identity.proto, identity §2 '세션 생성 내부 계약').
// 앱 코드는 다시 보내지 않는다(남는 다시 보내기는 grpc-js 투명 재시도와 메시 재시도 예산, docs/api/proto/README.md §2 '재시도').
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import { identityV1Identity } from '@peaket/contracts/proto';
import { PROTO_PROVIDER, type Provider } from './providers.ts';

/** 한 번 부를 때의 데드라인 [가정](정본에 값이 없다. 로그인 1건의 서버 쪽 시간 예산 안에서 wbs 2.12.1 성능 장부로 확정) */
export const IDENTITY_DEADLINE_MS = 2_000;
const OPTS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };

type Unary = (req: object, md: grpc.Metadata, opts: grpc.CallOptions, cb: (e: grpc.ServiceError | null, v?: Record<string, any>) => void) => grpc.ClientUnaryCall;
type SessionClient = grpc.Client & { CreateSession: Unary; EndSession: Unary; IssueReauthToken: Unary; GetLinkProposal: Unary; SeparateAccount: Unary; AddProvider: Unary };

export interface CreatedSession {
  accountId: string;
  sessionId: string;
  accessToken: string;
  accessExpiresAt: number;
  refreshToken: string;
  refreshExpiresAt: number;
  newAccount: boolean;
}

/** CreateSession 결과: 세션(연결을 맺었으면 그 제공자), 연결 제안, 연결 제안을 따라 왔지만 대상 계정이 아님(identity §2.1) */
export type LoginResult =
  | { kind: 'session'; session: CreatedSession; linkedProvider: Provider | null }
  | { kind: 'link-proposed'; proposalId: string; binding: string }
  | { kind: 'link-mismatch'; attemptsLeft: number };

export interface LinkProposalInfo {
  existingProvider: Provider;
  newProvider: Provider;
  expiresAt: number;
  attemptsLeft: number;
}

export type AddProviderResult = 'linked' | 'already-linked' | 'type-taken' | 'other-account' | 'reauth-required';
const ADD_RESULT: Record<string, AddProviderResult> = {
  ADD_PROVIDER_RESULT_LINKED: 'linked',
  ADD_PROVIDER_RESULT_ALREADY_LINKED: 'already-linked',
  ADD_PROVIDER_RESULT_PROVIDER_TYPE_TAKEN: 'type-taken',
  ADD_PROVIDER_RESULT_OTHER_ACCOUNT: 'other-account',
  ADD_PROVIDER_RESULT_REAUTH_REQUIRED: 'reauth-required',
};

const FROM_PROTO: Record<string, Provider> = { PROVIDER_KAKAO: 'kakao', PROVIDER_NAVER: 'naver', PROVIDER_GOOGLE: 'google' };
const isNotFound = (e: unknown) => (e as { code?: unknown })?.code === grpc.status.NOT_FOUND;

function sessionOf(r: Record<string, any>): CreatedSession {
  const s = r.session;
  return {
    accountId: s.account_id,
    sessionId: s.session_id,
    accessToken: s.access_token,
    accessExpiresAt: Number(s.access_token_expires_at_ms),
    refreshToken: s.refresh_token,
    refreshExpiresAt: Number(s.refresh_token_expires_at_ms),
    newAccount: Boolean(r.new_account),
  };
}

/**
 * 게이트웨이가 다시 쓴 x-forwarded-for 값 하나(docs/features/identity.md §6 '출발지', docs/infra.md §4.1 '클라이언트 IP', BUILD_ORDER HOT-400·PRF-020).
 * 여러 값(쉼표로 이음, 머리 여럿)·IP가 아닌 값·없음이면 ''(identity는 빈 값을 '모름'으로 본다). 앱 포트는 게이트웨이만 닿는다
 */
export function clientIpOf(req: Request): string {
  const v = (req.headers.get('x-forwarded-for') ?? '').trim();
  return isIP(v) ? v : '';
}

/**
 * 로그인 요청의 HTTP 요청 ID(법정 접속기록 줄과 조사 사본 `requestId`를 맞춘다, IR-13, asyncapi `InvestigationRequest.requestId`).
 * 게이트웨이가 붙인 `x-request-id`를 쓰고, 없거나 비었거나 지나치게 길면 새 UUID를 만든다
 */
export function requestIdOf(req: Pick<Request, 'headers'>): string {
  const v = req.headers.get('x-request-id');
  return typeof v === 'string' && v !== '' && v.length <= 200 ? v : randomUUID();
}

export type ReauthIssue = { result: 'ISSUED'; token: string; expiresAt: number } | { result: 'ACCOUNT_MISMATCH' } | { result: 'REVERIFY_REQUIRED' };

/**
 * 재인증 시작 폼 칸 purpose(웹 값) → 받는 쪽 작업 op(docs/security/authz-matrix.md §6 '받는 쪽 작업 op의 값', ADR-0293 결정 2·3).
 * 현장 스태프의 스캐너 세션 끝내기(SCANNER_SESSION_END)는 이 표에 없다. 스태프 호스트의 재인증(staff-login.ts)만 쓴다(ADR-0541).
 * 이 표에 없는 값(빈 값, 옛 high-risk, 대문자 op 이름, 모르는 값)은 받지 않는다. 표는 여기 한 곳에만 둔다
 */
export const REAUTH_PURPOSE_OPS = Object.freeze({
  'account-withdraw': 'ACCOUNT_WITHDRAW',
  'session-end': 'SESSION_END',
  'login-method-add': 'LOGIN_METHOD_ADD',
  'login-method-remove': 'LOGIN_METHOD_REMOVE',
  'account-merge': 'ACCOUNT_MERGE',
  'contact-change': 'CONTACT_CHANGE',
  'ticket-cancel': 'TICKET_CANCEL',
  'ticket-cancel-refund-account': 'TICKET_CANCEL_REFUND_ACCOUNT',
  'device-key-issue': 'DEVICE_KEY_ISSUE',
  'ticket-return': 'TICKET_RETURN',
  'transfer-request': 'TRANSFER_REQUEST',
  'refund-account': 'REFUND_ACCOUNT',
  'compensation-account': 'COMPENSATION_ACCOUNT',
  'shop-cancel-refund-account': 'SHOP_CANCEL_REFUND_ACCOUNT',
} as const);
export type ReauthPurpose = keyof typeof REAUTH_PURPOSE_OPS;
/** 현장 스태프 계정이 재인증하는 하나뿐인 작업(ADR-0541) */
export const STAFF_REAUTH_OP = 'SCANNER_SESSION_END';
export type FanReauthOp = (typeof REAUTH_PURPOSE_OPS)[ReauthPurpose];
export type ReauthOp = FanReauthOp | typeof STAFF_REAUTH_OP;

/** 웹 값을 작업으로. 표에 없으면 undefined(대소문자·앞뒤 공백을 고치지 않는다) */
export function reauthOpOf(purpose: string | null | undefined): FanReauthOp | undefined {
  return typeof purpose === 'string' && Object.hasOwn(REAUTH_PURPOSE_OPS, purpose) ? REAUTH_PURPOSE_OPS[purpose as ReauthPurpose] : undefined;
}

/** 진행 쿠키에서 꺼낸 작업이 표의 값인가 */
export const isReauthOp = (v: unknown): v is FanReauthOp => typeof v === 'string' && (Object.values(REAUTH_PURPOSE_OPS) as string[]).includes(v);

export class IdentityClient {
  readonly #client: SessionClient;

  constructor(address: string) {
    const def = protoLoader.fromJSON(identityV1Identity as Parameters<typeof protoLoader.fromJSON>[0], OPTS);
    const pkg = grpc.loadPackageDefinition(def) as unknown as { peaket: { identity: { v1: { SessionService: grpc.ServiceClientConstructor } } } };
    this.#client = new pkg.peaket.identity.v1.SessionService(address, grpc.credentials.createInsecure()) as unknown as SessionClient;
  }

  #call(method: 'CreateSession' | 'EndSession' | 'IssueReauthToken' | 'GetLinkProposal' | 'SeparateAccount' | 'AddProvider', req: object, requestId?: string): Promise<Record<string, any>> {
    return new Promise((res, rej) => {
      const metadata = new grpc.Metadata();
      // identity session.grpc가 이 값을 로그인 성공·실패 법정 줄 requestId로 쓴다(IR-13③)
      if (requestId) metadata.set('x-request-id', requestId);
      this.#client[method](req, metadata, { deadline: Date.now() + IDENTITY_DEADLINE_MS }, (e, v) => (e ? rej(e) : res(v ?? {})));
    });
  }

  /** @throws grpc NOT_FOUND 연결 제안이 없거나 만료(link가 있을 때) */
  async createSession(i: {
    idempotencyKey: string;
    provider: Provider;
    providerUserId: string;
    email: string | null;
    emailVerified: boolean;
    deviceId: string | null;
    /** 게이트웨이가 쓴 클라이언트 IP 하나(clientIpOf). 모르면 '' */
    clientIp?: string;
    userAgent: string;
    /** 이 로그인 HTTP 요청의 ID(requestIdOf). 없으면 identity가 멱등 키로 대신한다 */
    requestId?: string;
    authMethods: string[];
    link?: { proposalId: string; binding: string };
    /** 현장 스태프 전용 계정·세션(ADR-0490) */
    staff?: boolean;
  }): Promise<LoginResult> {
    const r = await this.#call('CreateSession', {
      idempotency_key: i.idempotencyKey,
      provider: PROTO_PROVIDER[i.provider],
      provider_user_id: i.providerUserId,
      email: i.email ?? '',
      email_verified: i.emailVerified,
      device_id: i.deviceId ?? '',
      // 게이트웨이(gw-fan)가 클라이언트 IP 하나로 다시 쓴 x-forwarded-for(docs/features/identity.md §6 '출발지', BUILD_ORDER HOT-400·PRF-020)
      client_ip: i.clientIp ?? '',
      user_agent: i.userAgent,
      auth_methods: i.authMethods,
      ...(i.staff === true ? { staff: true } : {}),
      ...(i.link ? { link_proposal_id: i.link.proposalId, link_binding: i.link.binding } : {}),
    }, i.requestId);
    if (r.outcome === 'link_proposal_id' && r.link_proposal_id && r.link_binding) return { kind: 'link-proposed', proposalId: r.link_proposal_id, binding: r.link_binding };
    if (r.outcome === 'link_mismatch') return { kind: 'link-mismatch', attemptsLeft: Number(r.link_mismatch?.attempts_left ?? 0) };
    if (r.outcome !== 'session' || !r.session) throw new Error(`CreateSession 결과를 모른다(${String(r.outcome)})`);
    return { kind: 'session', session: sessionOf(r), linkedProvider: FROM_PROTO[String(r.linked_provider)] ?? null };
  }

  /** 계정 설정의 로그인 수단 추가(SCR-040 ②, identity §2.1 '설정의 로그인 수단 연결·해제의 첫 구현') */
  async addProvider(i: { sessionId: string; accountId: string; reauthToken: string; provider: Provider; providerUserId: string }): Promise<{ result: AddProviderResult; mergeProposalId: string | null }> {
    const r = await this.#call('AddProvider', { session_id: i.sessionId, account_id: i.accountId, reauth_token: i.reauthToken, provider: PROTO_PROVIDER[i.provider], provider_user_id: i.providerUserId });
    const v = ADD_RESULT[String(r.result)];
    if (!v) throw new Error(`AddProvider 결과를 모른다(${String(r.result)})`);
    // 다른 계정이면 병합 제안 ID(만들 수 있었으면, identity §2.1 '계정 병합의 첫 구현')
    const m = typeof r.merge_proposal_id === 'string' && /^[A-Za-z0-9_-]{22}$/.test(r.merge_proposal_id) ? r.merge_proposal_id : null;
    return { result: v, mergeProposalId: v === 'other-account' ? m : null };
  }

  /** 없음·만료·묶음 값이 다르면 null */
  async getLinkProposal(i: { proposalId: string; binding: string }): Promise<LinkProposalInfo | null> {
    try {
      const r = await this.#call('GetLinkProposal', { link_proposal_id: i.proposalId, link_binding: i.binding });
      const existingProvider = FROM_PROTO[String(r.existing_provider)];
      const newProvider = FROM_PROTO[String(r.new_provider)];
      if (!existingProvider || !newProvider) throw new Error('GetLinkProposal 제공자를 모른다');
      return { existingProvider, newProvider, expiresAt: Number(r.expires_at_ms), attemptsLeft: Number(r.attempts_left) };
    } catch (e) {
      if (isNotFound(e)) return null;
      throw e;
    }
  }

  /** 없음·만료·묶음 값이 다르면 null */
  async separateAccount(i: { proposalId: string; binding: string; idempotencyKey: string; deviceId: string | null; userAgent: string }): Promise<CreatedSession | null> {
    try {
      const r = await this.#call('SeparateAccount', { link_proposal_id: i.proposalId, link_binding: i.binding, idempotency_key: i.idempotencyKey, device_id: i.deviceId ?? '', user_agent: i.userAgent });
      if (r.outcome !== 'session' || !r.session) throw new Error(`SeparateAccount 결과를 모른다(${String(r.outcome)})`);
      return sessionOf(r);
    } catch (e) {
      if (isNotFound(e)) return null;
      throw e;
    }
  }

  async endSession(i: { sessionId: string; accountId: string }, requestId?: string): Promise<{ ended: boolean }> {
    const r = await this.#call('EndSession', { session_id: i.sessionId, account_id: i.accountId }, requestId);
    return { ended: Boolean(r.ended) };
  }

  /** 재인증 토큰 받기. 작업은 operation(REAUTH_OPERATION_<op>)으로 넘기고 옛 칸 purpose는 채우지 않는다(ADR-0293 결정 3·4) */
  async issueReauthToken(i: { sessionId: string; accountId: string; provider: Provider; providerUserId: string; strength: 'verified' | 'requested'; operation: ReauthOp; clientIp?: string; userAgent: string }): Promise<ReauthIssue> {
    const r = await this.#call('IssueReauthToken', {
      session_id: i.sessionId,
      account_id: i.accountId,
      provider: PROTO_PROVIDER[i.provider],
      provider_user_id: i.providerUserId,
      strength: i.strength === 'verified' ? 'REAUTH_STRENGTH_VERIFIED' : 'REAUTH_STRENGTH_REQUESTED',
      client_ip: i.clientIp ?? '',
      user_agent: i.userAgent,
      operation: `REAUTH_OPERATION_${i.operation}`,
    });
    if (r.result === 'REAUTH_RESULT_ISSUED') return { result: 'ISSUED', token: r.reauth_token, expiresAt: Number(r.reauth_token_expires_at_ms) };
    if (r.result === 'REAUTH_RESULT_ACCOUNT_MISMATCH') return { result: 'ACCOUNT_MISMATCH' };
    if (r.result === 'REAUTH_RESULT_REVERIFY_REQUIRED') return { result: 'REVERIFY_REQUIRED' };
    throw new Error(`IssueReauthToken 결과를 모른다(${String(r.result)})`);
  }

  close(): void {
    this.#client.close();
  }
}
