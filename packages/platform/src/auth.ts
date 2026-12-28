// 서비스의 인증(누구인가)·인가(무엇을 해도 되는가) 뼈대(openspec 변경 add-service-structure-and-request-checks 결정 7·8).
// 이 파일이 내는 것: 요청자 타입(Principal)과 꺼내는 함수, @Roles 데코레이터, 모든 요청에 거는 AuthGuard,
// 스캐너 경로의 ScannerGuard, 내부 경로의 InternalTokenGuard, 시작 때 설정을 확인하는 RolesCheck, 종료 세션 목록(TerminatedSessions).
// 시험은 test/auth-guard.test.ts에 있다.
//
// 판정의 바탕
// - 게이트웨이가 토큰을 검증하고 신원을 내부 머리로 넘긴다. 서비스는 토큰을 다시 검증하지 않는다(docs/features/identity.md §3)
// - 끝난 세션은 메모리의 종료 세션 목록(종료 시각 + 15분)으로 거절한다(ASVS v5.0.0-7.4.1)
// - 역할은 토큰에 없다. 처리기마다 허용 역할을 적고(authz-matrix §5.5), 관리 역할은 요청마다 identity GetAdminAuthz로 받는다
//   (소유자 결정 2026-10-31, ADR-0172: 5초 캐시, 위험 작업은 캐시 없이, 답이 없으면 503 authz-unavailable)
import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnModuleInit,
  Optional,
  SetMetadata,
  type Type,
  UnauthorizedException,
  createParamDecorator,
} from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants.js';
import { FASTIFY_ROUTE_CONFIG_METADATA } from '@nestjs/platform-fastify/constants.js';
import { DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Clock } from './clock.js';
import { requestContext } from './context.js';
import type { HotPathMetrics } from './hot-path.js';
import { ProblemError } from './problem.js';
import { requestUrlOf } from './request-url.js';
import { constantTimeEqual } from './secret-compare.js';
import { IDEMPOTENT_METADATA, type IdempotentOptions, prepareIdempotency } from './idempotency.js';
import { PURCHASE_REJECTION_PROBLEMS, PURCHASE_SIGNED_METADATA, type PurchaseRejection, type PurchaseSessionPort, verifyPurchaseRequest } from './purchase-auth.js';
import { IDEMPOTENCY_KEY_BY_MODULE, PURCHASE_SIGNATURE_BY_MODULE, throwAttachedValidationError } from './request-checks.js';
import type { TenantRateLimitPort } from './tenant-rate-limit.js';
import {
  athOf,
  DpopRejected,
  SCANNER_AUTH_METADATA,
  SCANNER_MTLS_AUTH_HEADER,
  SCANNER_MTLS_CERT_HEADER,
  SCANNER_MTLS_CNF_HEADER,
  type ScannerAuthOptions,
  type ScannerAuthRejection,
  ScannerAuthState,
  type ScannerDeviceRecord,
  type ScannerMtlsOptions,
  type ScannerSessionAnswer,
  type ScannerStaffRole,
  verifyDpopProof,
} from './scanner-auth.js';

/** 허용 역할 값(docs/security/authz-matrix.md §5.5 표, openapi x-peaket-roles) */
export const ROLE_VALUES = [
  'public', 'fan', 'staff', 'partner_admin', 'partner_member', 'viewer', 'operator', 'commander', 'cs_agent', 'cs_lead',
  'scanner_device', 'gate_staff', 'gate_lead', 'box_office',
] as const;
export type RoleValue = (typeof ROLE_VALUES)[number];
export type Audience = 'fan' | 'staff' | 'partner' | 'ops' | 'scanner';

/** 역할이 속한 토큰 대상(게이트웨이). public은 대상이 없다 */
const AUDIENCE_OF: Record<Exclude<RoleValue, 'public'>, Audience> = {
  fan: 'fan',
  staff: 'staff',
  partner_admin: 'partner', partner_member: 'partner',
  viewer: 'ops', operator: 'ops', commander: 'ops', cs_agent: 'ops', cs_lead: 'ops',
  scanner_device: 'scanner', gate_staff: 'scanner', gate_lead: 'scanner', box_office: 'scanner',
};
/** 역할 값이 그 대상에 속하는가(public과 표에 없는 값은 어디에도 속하지 않는다) */
const hasAudience = (role: RoleValue, aud: Audience): boolean => AUDIENCE_OF[role as Exclude<RoleValue, 'public'>] === aud;
const AUDIENCES: readonly string[] = ['fan', 'staff', 'partner', 'ops', 'scanner'];

export interface RolesOptions {
  /** 함께 있어야 하는 스코프(예: ticket:buy). 하나라도 없으면 403 */
  scopes?: readonly string[];
  /**
   * 위험 작업: 역할 캐시를 쓰지 않고 identity에 다시 묻는다(ADR-0172 결정 2). 재인증 토큰 머리(X-Reauth-Token)가 온 요청은
   * 이 칸이 없어도 가드가 그렇게 판정한다. 그 머리 없이도 되는 위험 작업(1인 운영 명령)에 단다
   */
  fresh?: boolean;
  /** 비밀번호 바꾸기 필요 세션(관리 토큰 scope password:change)도 받는 처리기: 비밀번호 바꾸기·로그아웃만(identity §6 BOT-123, auth-controls §3.5) */
  passwordChangeSession?: boolean;
}

export interface RolesPolicy {
  roles: readonly RoleValue[];
  scopes: readonly string[];
  fresh: boolean;
  passwordChangeSession: boolean;
}

/** 비밀번호 바꾸기와 로그아웃만 되는 관리 세션의 스코프(auth-controls §3.5, BOT-123) */
export const PASSWORD_CHANGE_SCOPE = 'password:change';
/**
 * 휴대폰 본인확인의 유효기간(1년)이 끝난 팬의 표시 스코프(ADR-0631). ticket:buy와 함께 싣는다.
 * 대기열에 들어가기 전(로비 참가·사전 검증)에만 본다. 줄을 선 뒤의 예매는 막지 않는다
 */
export const IDENTITY_EXPIRED_SCOPE = 'idv:expired';

export const ROLES_METADATA = 'peaket:roles';

/**
 * Fastify 경로 설정 칸: 처리기에 단 @Roles가 같은 정책을 여기에도 적는다(W9-fix3 F5). 칸막이 경로는 본문을 읽기 전(onRequest)에 이 정책으로
 * 신원을 판정한다(docs/api/guidelines.md §7 '본문을 읽기 전의 차례'). 클래스에만 단 허용 역할은 이 칸에 들어가지 않는다
 */
export const ROUTE_ROLES_KEY = 'peaketRoles';

/** 서비스 사이 내부 HTTP의 공유 토큰 주입 이름(환경 값 PEAKET_INTERNAL_TOKEN) */
export const INTERNAL_TOKEN = Symbol.for('peaket.platform.internal-token');
/** 운영처럼 내부 토큰이 꼭 있어야 하는 환경인지(platformRoot가 PEAKET_ENV로 정한다) */
export const INTERNAL_TOKEN_REQUIRED = Symbol.for('peaket.platform.internal-token-required');

/**
 * 서비스 사이 내부 HTTP 처리기의 공유 토큰 검사(BAT-425). 공개 게이트웨이에 노출하지 않는 경로에만 쓴다.
 * local·ci에서만 토큰 없이 통과하고(시험·로컬 편의), 그 밖의 환경은 토큰이 없으면 시작을 막는다.
 * 토큰 비교는 공용 `constantTimeEqual`(SHA-256 둘을 `timingSafeEqual`로 한 번, 길이가 달라도 일찍 끝내지 않음, W9-fix3 F2)로 한다.
 */
@Injectable()
export class InternalTokenGuard implements CanActivate, OnModuleInit {
  constructor(
    @Inject(INTERNAL_TOKEN) private readonly expected?: string,
    @Optional() @Inject(INTERNAL_TOKEN_REQUIRED) private readonly required = false,
  ) {}

  onModuleInit(): void {
    if (this.required && !this.expected) {
      throw new Error('PEAKET_INTERNAL_TOKEN이 없다(운영에서는 내부 HTTP 공유 토큰이 꼭 필요하다)');
    }
  }

  canActivate(context: ExecutionContext): boolean {
    if (!this.expected) return !this.required;
    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const got = request.headers['x-peaket-internal-token'];
    const value = Array.isArray(got) ? got[0] : got;
    return typeof value === 'string' && constantTimeEqual(value, this.expected);
  }
}

/** 처리기(또는 컨트롤러 전체)의 허용 역할. 모든 처리기에 있어야 하고 없으면 서비스가 시작하지 않는다(AZ-T1) */
export function Roles(roles: readonly RoleValue[], options: RolesOptions = {}): MethodDecorator & ClassDecorator {
  if (roles.length === 0) throw new Error('허용 역할 목록이 비었다(공개 작업은 [public])');
  if (new Set(roles).size !== roles.length) throw new Error(`허용 역할에 같은 값이 두 번 있다: ${roles.join(', ')}`);
  const policy: RolesPolicy = { roles: [...roles], scopes: [...(options.scopes ?? [])], fresh: options.fresh === true, passwordChangeSession: options.passwordChangeSession === true };
  const setRoles = SetMetadata(ROLES_METADATA, policy);
  return ((target: object, key?: string | symbol, descriptor?: PropertyDescriptor) => {
    if (key === undefined || descriptor === undefined) return setRoles(target as Type<unknown>);
    // 처리기에 단 정책은 경로 설정에도 적는다(본문 전 신원 판정이 읽는다, ROUTE_ROLES_KEY)
    const fn = descriptor.value as object;
    const prev = (Reflect.getMetadata(FASTIFY_ROUTE_CONFIG_METADATA, fn) as Record<string, unknown> | undefined) ?? {};
    Reflect.defineMetadata(FASTIFY_ROUTE_CONFIG_METADATA, { ...prev, [ROUTE_ROLES_KEY]: policy }, fn);
    return setRoles(target, key, descriptor);
  }) as MethodDecorator & ClassDecorator;
}

/** 판정한 요청자. 계정·세션·pid는 게이트웨이 머리, 역할·테넌트는 요청마다 identity에서 받은 값이다 */
export interface Principal {
  accountId: string;
  sessionId: string;
  aud: Audience;
  scopes: string[];
  pid?: string;
  /** pid 키 전환 기간의 옛 pid */
  pidPrev?: string;
  /** 관리 계정의 지금 역할(팬은 없다). 스캐너는 기기 증명 뒤 CheckScannerSession의 역할이다 */
  role?: string;
  /** 파트너 테넌트(promoter_id). 경로·쿼리·본문의 promoterId가 아니라 이 값만 쓴다(authz-matrix §3.3) */
  tenantId?: string;
  /** 스캐너 기기 증명을 통과한 등록 기기 ID(GAT-170, scanner-auth.ts) */
  deviceId?: string;
  /** 스캐너 세션이 가리키는 회차(GAT-180). 경로 회차와 대조한다 */
  eventId?: string;
  /** 스캐너 세션의 배정과 역할 유효 창(GAT-170 잔여, 근무 준비 응답) */
  assignmentId?: string;
  staffValidFromMs?: number;
  staffValidUntilMs?: number;
  proxy?: boolean;
}

/** 지금 요청의 요청자(공개 경로나 요청 밖이면 undefined) */
export function currentPrincipal(): Principal | undefined {
  return requestContext()?.principal;
}

/** 처리기 매개변수로 요청자를 받는다 */
export const CurrentPrincipal = createParamDecorator(() => currentPrincipal());

/** 액세스 토큰 수명(15분). 종료 세션은 종료 시각부터 이만큼 둔다(identity §3) */
export const TERMINATED_SESSION_TTL_MS = 15 * 60_000;

/** 메모리 안의 종료 세션 목록. 상한을 두지 않는다(오래된 것을 밀어내면 끝난 세션이 다시 통한다) */
export class TerminatedSessions {
  readonly #until = new Map<string, number>();
  #sweptAt = 0;

  constructor(private readonly clock: Clock) {}

  /** @param terminatedAtMs 종료 시각(사건의 terminatedAt). 없으면 지금 */
  add(sessionId: string, terminatedAtMs?: number): void {
    const now = this.clock.now();
    const until = (terminatedAtMs ?? now) + TERMINATED_SESSION_TTL_MS;
    this.sweep(now);
    if (until <= now) return;
    const prev = this.#until.get(sessionId);
    if (prev === undefined || prev < until) this.#until.set(sessionId, until);
  }

  has(sessionId: string): boolean {
    const until = this.#until.get(sessionId);
    if (until === undefined) return false;
    if (until <= this.clock.now()) {
      this.#until.delete(sessionId);
      return false;
    }
    return true;
  }

  get size(): number {
    return this.#until.size;
  }

  /** 지난 항목을 1분에 한 번 지운다 */
  private sweep(now: number): void {
    if (now - this.#sweptAt < 60_000) return;
    this.#sweptAt = now;
    for (const [sid, until] of this.#until) if (until <= now) this.#until.delete(sid);
  }
}

/** identity GetAdminAuthz의 답(identity.proto AdminAuthzService) */
export interface AdminAuthz {
  /** 그 세션이 그 계정의 살아 있는 관리 세션이고 계정이 로그인할 수 있으면 true. false면 401 */
  valid: boolean;
  role: string;
  /** 파트너만. 관제 계정은 비운다 */
  tenantId?: string;
}

/** identity-svc AdminAuthzService.GetAdminAuthz를 부르는 포트(gRPC 어댑터는 서비스가 넣는다) */
export interface AdminAuthzPort {
  /** opts.timeoutMs는 이 조회에 쓸 수 있는 시간(gRPC 데드라인으로 넘긴다), signal은 그 시간이 지나면 끊긴다 */
  getAdminAuthz(q: { adminAccountId: string; sessionId: string }, opts?: { timeoutMs: number; signal: AbortSignal }): Promise<AdminAuthz>;
}

/** identity 조회의 시간 한도 [가정]. 남은 처리 시간이 더 짧으면 그것을 쓴다. 넘으면 503(코드 리뷰 2026-11-01: 한도가 없어 매달렸다) */
export const ADMIN_AUTHZ_TIMEOUT_MS = 1000;

/** 역할 캐시 시간(ADR-0172 결정 2, [가정]) */
export const ADMIN_AUTHZ_CACHE_MS = 5000;

/** (계정, 세션)마다 5초. valid=false는 넣지 않는다 */
class AdminAuthzCache {
  readonly #bySession = new Map<string, Map<string, { value: AdminAuthz; at: number }>>();

  constructor(private readonly clock: Clock) {}

  get(accountId: string, sessionId: string): AdminAuthz | undefined {
    const e = this.#bySession.get(sessionId)?.get(accountId);
    if (!e) return undefined;
    if (this.clock.now() - e.at >= ADMIN_AUTHZ_CACHE_MS) {
      this.#bySession.get(sessionId)?.delete(accountId);
      return undefined;
    }
    return e.value;
  }

  set(accountId: string, sessionId: string, value: AdminAuthz): void {
    let m = this.#bySession.get(sessionId);
    if (!m) this.#bySession.set(sessionId, (m = new Map()));
    m.set(accountId, { value, at: this.clock.now() });
    if (this.#bySession.size > 10_000) this.sweep();
  }

  deleteSession(sessionId: string): void {
    this.#bySession.delete(sessionId);
  }

  private sweep(): void {
    const now = this.clock.now();
    for (const [sid, m] of this.#bySession) {
      for (const [acc, e] of m) if (now - e.at >= ADMIN_AUTHZ_CACHE_MS) m.delete(acc);
      if (m.size === 0) this.#bySession.delete(sid);
    }
  }
}

/** 판정할 수 없어 닫는다(ADR-0172 결정 4) */
export function authzUnavailable(cause?: unknown): ProblemError {
  return new ProblemError({ type: 'authz-unavailable', status: 503, title: '권한을 확인하지 못했습니다', retryAfterSeconds: 1, cause });
}

/** 서비스 하나의 인증 상태(종료 세션 목록, 역할 캐시, identity 포트) */
export class AuthState {
  readonly terminated: TerminatedSessions;
  /**
   * 신원 역할(public 말고)을 허용한 처리기(`컨트롤러.메서드`). 시작 때 RolesCheck가 채운다.
   * 하나라도 있으면 local·ci 밖에서 종료 세션 목록 소비 없이 듣지 않는다(PlatformService.listen, ADR-0333 결정 3)
   */
  readonly identityHandlers: string[] = [];
  readonly #cache: AdminAuthzCache;

  constructor(
    readonly clock: Clock,
    readonly adminAuthz?: AdminAuthzPort,
    /** 관리 역할 처리기가 있는데 adminAuthz가 없으면 시작을 막는다(문서 뽑기에서는 끈다). 구매 세션 포트도 같다 */
    readonly requireAdminAuthz = true,
    /** 구매 요청 인증 훅(@PurchaseSigned)의 구매 세션 포트와 거절을 세는 곳 */
    readonly purchase: { sessions?: PurchaseSessionPort; onRejected?: (reason: PurchaseRejection) => void } = {},
    /** 핫패스 구간 진단(BAT-028). 없으면 계측하지 않는다 */
    readonly hotPath?: HotPathMetrics,
    /** 스캐너 기기 증명·세션 판정 포트(GAT-170). 없으면 스캐너 역할 처리기가 시작하지 않는다 */
    readonly scanner?: ScannerAuthState,
    /**
     * 파트너 테넌트 한도(BAT-173, D-T50 ⑦). 신원·역할 판정 뒤에 테넌트별로 센다.
     * 없으면 local·ci에서는 세지 않고, 그 밖의 환경에서 파트너 역할 처리기가 있으면 시작하지 않는다
     */
    readonly tenantRateLimit?: TenantRateLimitPort,
    /** local·ci 밖에서 파트너 역할 처리기에 테넌트 한도가 없으면 시작을 막는다(RolesCheck) */
    readonly requireTenantRateLimit = true,
  ) {
    this.terminated = new TerminatedSessions(clock);
    this.#cache = new AdminAuthzCache(clock);
  }

  /** 세션 종료 사건(control.sessions-terminated)을 받았다. 목록에 넣고 그 세션의 역할 캐시를 지운다 */
  terminateSession(e: { sessionId: string; terminatedAt?: string }): void {
    if (!e.sessionId) return;
    const at = e.terminatedAt === undefined ? Number.NaN : Date.parse(e.terminatedAt);
    this.terminated.add(e.sessionId, Number.isFinite(at) ? at : undefined);
    this.#cache.deleteSession(e.sessionId);
  }

  /**
   * 관리 세션의 역할을 identity에 묻는다. fresh면 캐시를 건너뛰고(위험 작업), 아니면 5초 캐시를 쓴다.
   * 남은 처리 시간이 1초보다 짧으면 그만큼만 기다린다. 기다려도 답이 없으면 503 authz-unavailable로 닫는다.
   * 캐시에는 valid=true만 넣고, 조회하는 사이 세션이 끝났으면 넣지 않는다.
   */
  async adminAuthzOf(accountId: string, sessionId: string, fresh: boolean): Promise<AdminAuthz> {
    if (!fresh) {
      const hit = this.#cache.get(accountId, sessionId);
      if (hit) return hit;
    }
    if (!this.adminAuthz) throw authzUnavailable();
    const remaining = requestContext()?.deadline.remainingMs() ?? ADMIN_AUTHZ_TIMEOUT_MS;
    const timeoutMs = Math.max(0, Math.min(ADMIN_AUTHZ_TIMEOUT_MS, remaining));
    const abort = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    const expired = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        abort.abort();
        reject(new Error(`identity 조회가 ${timeoutMs}ms 안에 끝나지 않았다`));
      }, timeoutMs);
    });
    let got: AdminAuthz;
    try {
      got = await Promise.race([this.adminAuthz.getAdminAuthz({ adminAccountId: accountId, sessionId }, { timeoutMs, signal: abort.signal }), expired]);
    } catch (err) {
      throw authzUnavailable(err);
    } finally {
      clearTimeout(timer);
    }
    // 조회 중에 세션이 끝났으면 넣지 않는다
    if (!fresh && got.valid && !this.terminated.has(sessionId)) this.#cache.set(accountId, sessionId, got);
    return got;
  }
}

export const AUTH_STATE = Symbol.for('peaket.platform.authState');

// 신원 머리 한 값을 받는다. 빈 값·여러 값(배열)·1024자 초과는 신원 없음으로 본다(머리 값은 1024자까지만 받는다).
// 게이트웨이가 넣는 값이라도 그대로 믿지 않는다.
const one = (v: string | string[] | undefined): string | undefined => (typeof v === 'string' && v.length > 0 && v.length <= 1024 ? v : undefined);

/** 게이트웨이 내부 머리의 신원(x-user-id·x-session-id·x-user-aud는 셋 다 있어야 한다) */
function identityOf(headers: FastifyRequest['headers']): Principal | undefined {
  const accountId = one(headers['x-user-id']);
  const sessionId = one(headers['x-session-id']);
  const aud = one(headers['x-user-aud']);
  if (!accountId || !sessionId || !aud || !AUDIENCES.includes(aud)) return undefined;
  const rawScope = headers['x-user-scope'];
  const scope = one(rawScope);
  // 관리 신원은 스코프 머리가 있는데 읽지 못하면(여럿·1024자 넘음·쉼표) 신원 없음으로 닫는다: 제한 스코프가 빠져 보통 세션처럼 통과하지 않게(새 맥락 리뷰 2026-11-05). 빈 값은 스코프 없음이다
  if ((aud === 'partner' || aud === 'ops') && rawScope !== undefined && (typeof rawScope !== 'string' || rawScope.length > 1024 || rawScope.includes(','))) return undefined;
  const p: Principal = { accountId, sessionId, aud: aud as Audience, scopes: (scope ?? '').split(/\s+/).filter(Boolean) };
  const pid = one(headers['x-user-pid']);
  const pidPrev = one(headers['x-user-pid-prev']);
  if (pid) p.pid = pid;
  if (pidPrev) p.pidPrev = pidPrev;
  return p;
}

/** 쿠키 경로의 challenge(docs/api/guidelines.md §12) */
export const COOKIE_CHALLENGE = 'Cookie realm="peaket"';

/**
 * 신원 판정(공용 가드의 앞부분, docs/api/guidelines.md §7 '본문을 읽기 전의 차례' ①). AuthGuard와 본문 전 판정(admitBeforeBody)이 함께 쓴다(둘이 갈라지지 않게).
 * 순서: 공개 → 신원 머리 셋 → 종료 세션 → 대상 → 스코프 → 관리 대상이면 identity 세션 판정(역할 캐시) → 비밀번호 바꾸기 필요 세션 → 역할.
 * 익명으로 통과하면(공개 작업, 신원 없는 기기 증명 경로) undefined. 거절은 401 UnauthorizedException(부르는 쪽이 WWW-Authenticate를 단다)·403·503(authz-unavailable)을 던진다
 */
async function judgeIdentity(state: AuthState, policy: RolesPolicy, headers: FastifyRequest['headers'], deviceOnly: boolean): Promise<Principal | undefined> {
  const roles = policy.roles.filter((r) => r !== 'public') as Exclude<RoleValue, 'public'>[];
  const identity = identityOf(headers);
  // 공개 작업: 공개만 허용하면 신원 머리를 보지 않고, 세션이 있으면 더 보이는 작업([public, fan])은 신원이 없을 때만 익명으로 통과
  if (policy.roles.includes('public') && (roles.length === 0 || !identity)) return undefined;
  if (!identity) {
    if (deviceOnly) return undefined;
    throw new UnauthorizedException();
  }
  if (state.terminated.has(identity.sessionId)) throw new UnauthorizedException();
  if (!roles.some((r) => AUDIENCE_OF[r] === identity.aud)) throw new UnauthorizedException();
  for (const s of policy.scopes) if (!identity.scopes.includes(s)) throw new ForbiddenException();
  if (identity.aud !== 'partner' && identity.aud !== 'ops') return identity;
  // 재인증 토큰을 받는 작업은 위험 작업이다(ADR-0172 결정 2). 토큰을 빼면 처리기가 403 reauth-required로 막으므로 머리로 가려도 새지 않는다
  const fresh = policy.fresh || headers['x-reauth-token'] !== undefined;
  const authz = await state.adminAuthzOf(identity.accountId, identity.sessionId, fresh);
  if (!authz.valid) throw new UnauthorizedException();
  // 비밀번호 바꾸기 필요 세션은 연 처리기(비밀번호 바꾸기·로그아웃)만(auth-controls §3.5, AC-T4). 끝난 세션이면 위에서 먼저 401이다
  if (identity.scopes.includes(PASSWORD_CHANGE_SCOPE) && !policy.passwordChangeSession) {
    throw new ProblemError({ type: 'password-change-required', status: 403, title: '비밀번호를 먼저 바꿔 주세요' });
  }
  const role = authz.role as RoleValue;
  if (!roles.includes(role as Exclude<RoleValue, 'public'>) || AUDIENCE_OF[role as Exclude<RoleValue, 'public'>] !== identity.aud) {
    throw new ForbiddenException();
  }
  const principal: Principal = { ...identity, role: authz.role };
  if (authz.tenantId) principal.tenantId = authz.tenantId;
  return principal;
}

/**
 * 역할·스코프로 거절한 요청 줄에 부른 사람의 가명을 남긴다(docs/security/authz-matrix.md §2 7 '거절도 남긴다').
 * 앞서는 통과한 뒤에만 넣어, 403 줄로는 누가 시도했는지 알 수 없었다. 401은 신원을 믿을 수 없어 넣지 않고, 통과한 요청에는 일이 늘지 않는다
 */
function identifyRejected(err: unknown, headers: FastifyRequest['headers']): void {
  if (err instanceof UnauthorizedException) return;
  const id = identityOf(headers);
  if (id) requestContext()?.log.identify({ pid: id.pid, sessionId: id.sessionId, accountId: id.accountId });
}

/**
 * 칸막이 경로의 본문 전 신원 판정(W9-fix3 F5, docs/api/guidelines.md §7 '본문을 읽기 전의 차례' ①). 칸막이 자리를 잡기 전(onRequest)에 부른다.
 * 공용 가드와 같은 판정 함수를 쓰고 같은 오류를 던진다(401은 UnauthorizedException이라 부르는 쪽이 WWW-Authenticate를 단다). 역할 캐시를 쓰므로
 * 뒤의 가드(④)는 같은 세션을 identity에 다시 묻지 않는다. 허용 역할이 public뿐이면 아무것도 보지 않는다.
 * 기기 증명은 여기서 보지 못하므로 scanner_device를 허용한 경로의 신원 없는 요청은 통과시키고 ④의 가드·스캐너 가드에 맡긴다(가드보다 엄하게 거절하지 않는다)
 */
export async function admitBeforeBody(state: AuthState, policy: RolesPolicy, headers: FastifyRequest['headers']): Promise<void> {
  try {
    await judgeIdentity(state, policy, headers, policy.roles.includes('scanner_device'));
  } catch (err) {
    identifyRejected(err, headers);
    throw err;
  }
}

/** 모든 요청에 거는 가드(전역). 순서: 신원 판정(judgeIdentity: 공개 → 신원 → 종료 세션 → 대상 → 스코프 → 관리 역할) → 멱등 키 → 구매 세션 요청 서명 → 경로 스키마 검사 실패 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(AUTH_STATE) private readonly state: AuthState,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (ctx.getType() !== 'http') return true;
    const done = this.state.hotPath?.start('http.auth');
    try {
    const policy = this.reflector.getAllAndOverride<RolesPolicy | undefined>(ROLES_METADATA, [ctx.getHandler(), ctx.getClass()]);
    // 시작 때 모든 처리기를 확인하므로 여기 오지 않는다. 와도 닫는다
    if (!policy) throw new ForbiddenException();
    const http = ctx.switchToHttp();
    const request = http.getRequest<FastifyRequest>();
    const challenge = () => void http.getResponse<FastifyReply>().header('www-authenticate', COOKIE_CHALLENGE);
    const scannerOptions = this.reflector.getAllAndOverride<ScannerAuthOptions | undefined>(SCANNER_AUTH_METADATA, [ctx.getHandler(), ctx.getClass()]);
    // 기기 증명만 하는 스캐너 경로(기기 승인 코드·토큰·기기 인증 업로드)는 사람 신원 머리가 없다.
    // 역할 판정과 기기 상태·세션은 뒤의 ScannerGuard가 한다.
    const deviceOnly = scannerOptions !== undefined && scannerOptions.token !== 'required' && policy.roles.includes('scanner_device');
    let principal: Principal | undefined;
    try {
      principal = await judgeIdentity(this.state, policy, request.headers, deviceOnly);
    } catch (err) {
      if (err instanceof UnauthorizedException) challenge();
      identifyRejected(err, request.headers);
      throw err;
    }
    // 공개 작업이나 신원 없는 기기 증명 경로는 익명으로 통과(검사 실패만 낸다)
    if (!principal) {
      throwAttachedValidationError(request);
      return true;
    }
    const rc = requestContext();
    if (rc) {
      rc.principal = principal;
      rc.log.identify({ pid: principal.pid, sessionId: principal.sessionId, accountId: principal.accountId });
    }
    // 파트너 테넌트 한도(BAT-173, D-T50 ⑦): 신원·역할 판정 뒤에 센다. 클라이언트가 보낸 테넌트 머리·본문은 믿지 않고
    // identity GetAdminAuthz가 준 principal.tenantId만 쓴다(ADR-0172). 601번째부터 429 about:blank + Retry-After + no-store.
    // 판정 실패(Redis 마감·연결·스크립트)는 포트가 열림으로 답하므로 여기서 5xx로 닫지 않는다.
    if (principal.aud === 'partner' && principal.tenantId !== undefined && this.state.tenantRateLimit) {
      const verdict = await this.state.tenantRateLimit.check(principal.tenantId);
      if (!verdict.allowed) {
        const reply = http.getResponse<FastifyReply>();
        void reply.header('retry-after', String(verdict.retryAfterSeconds));
        void reply.header('cache-control', 'no-store');
        // ProblemError는 about:blank를 만들 수 없다(슬러그 규칙). 전역 필터가 about:blank·Too Many Requests·instance·traceId로 바꾼다
        throw new HttpException('Too Many Requests', 429);
      }
    }
    // 멱등 키는 신원 판정 뒤, 모양 검사 실패보다 먼저 본다(두 검사 길의 순서가 같다, add-idempotency-and-outbox 결정 1)
    const idempotent = this.reflector.get<IdempotentOptions | undefined>(IDEMPOTENT_METADATA, ctx.getHandler());
    if (idempotent) prepareIdempotency(request, idempotent, principal.accountId);
    // 구매 세션 요청 서명은 형식만 보는 멱등 키 뒤, 모양 검사보다 먼저 본다. 틀리면 401이고 일련번호를 올리지 않는다
    // (openspec 변경 add-breakers-purchase-auth-and-grpc-channel 결정 6·7)
    if (this.reflector.get<boolean | undefined>(PURCHASE_SIGNED_METADATA, ctx.getHandler()) === true) {
      const port = this.state.purchase.sessions;
      // 시작 확인이 막으므로 오지 않는다. 와도 닫는다
      if (!port) {
        challenge();
        throw new UnauthorizedException();
      }
      const rejected = await verifyPurchaseRequest(request, principal, port);
      if (rejected) {
        this.state.purchase.onRejected?.(rejected);
        // 이유별 이름 붙은 401(BAS-040). 신원 401과 같은 WWW-Authenticate를 싣는다(RFC 9110 §15.5.2)
        challenge();
        throw new ProblemError({ ...PURCHASE_REJECTION_PROBLEMS[rejected] });
      }
    }
    throwAttachedValidationError(request);
    return true;
    } finally {
      done?.();
    }
  }
}

const singleHeader = (v: string | string[] | undefined): string | undefined => (typeof v === 'string' ? v : Array.isArray(v) ? v[0] : undefined);

const scannerUnauthorized = (reply: FastifyReply, error: 'invalid_token' | 'invalid_dpop_proof'): UnauthorizedException => {
  void reply.header('www-authenticate', `DPoP error="${error}"`);
  return new UnauthorizedException();
};

/** 가드가 던진 거절에 붙인 이유 이름표(O-T37 ⑨) */
const rejectionReasons = new WeakMap<object, ScannerAuthRejection>();

const rejected = <E extends Error>(reason: ScannerAuthRejection, error: E): E => {
  rejectionReasons.set(error, reason);
  return error;
};

/** 스태프 토큰·기기 증명이 맞지 않는 401(이름표 token) */
const tokenRejected = (reply: FastifyReply): UnauthorizedException => rejected('token', scannerUnauthorized(reply, 'invalid_token'));

/** 거절이면 그 이름표, 판정에 닿지 못한 503이면 unavailable, 그 밖(예상 못 한 오류)은 없음 */
const rejectionOf = (e: unknown): ScannerAuthRejection | undefined => {
  if (typeof e !== 'object' || e === null) return undefined;
  const tagged = rejectionReasons.get(e);
  if (tagged !== undefined) return tagged;
  if (e instanceof ProblemError && e.slug === 'scanner-auth-unavailable') return 'unavailable';
  return undefined;
};

/**
 * mTLS 선택지(PoC): 게이트웨이가 TLS 계층에서 인증서를 검증하고, 클라이언트가 보낸 같은 이름의
 * 머리를 지운 뒤 비밀 값과 인증서 지문을 넣었을 때만 DPoP 증명 없이 받는다. 받으면 인증서 지문을 돌려준다.
 * mtls 설정이 없거나 그 머리가 없으면 undefined이고 부르는 쪽이 DPoP로 내려간다. 비밀 값이 다르면 401로 던진다(가짜 머리로 통과하지 않는다).
 * 정본(docs/features/offline-gate.md GAT-170 mTLS PoC)은 비밀 값이 달라도 DPoP로 내려간다고 적어 이 코드와 다르다. 어느 쪽이 맞는지 정하지 않았다.
 */
function mtlsThumbprintOf(request: FastifyRequest, reply: FastifyReply, mtls: ScannerMtlsOptions | undefined, deviceOnly: boolean): string | undefined {
  if (!mtls) return undefined;
  const mtlsHeader = singleHeader(request.headers[mtls.authenticatedHeader ?? SCANNER_MTLS_AUTH_HEADER]);
  if (mtlsHeader === undefined) return undefined;
  if (!constantTimeEqual(mtlsHeader, mtls.secret)) throw tokenRejected(reply);
  const cert = singleHeader(request.headers[mtls.certThumbprintHeader ?? SCANNER_MTLS_CERT_HEADER]);
  const cnf = singleHeader(request.headers[mtls.tokenConfirmationHeader ?? SCANNER_MTLS_CNF_HEADER]);
  // 기기 인증만 하는 경로는 스태프 토큰이 없어 cnf가 없다. 토큰이 붙는 경로만 cert와 cnf를 대조한다.
  if (!cert) throw tokenRejected(reply);
  if (!deviceOnly && (!cnf || cert !== cnf)) throw tokenRejected(reply);
  return cert;
}

/** 판정을 통과한 스캐너 요청의 요청자. staff가 없으면(기기만 증명한 경로) 기기 ID가 계정 자리에 든다 */
function scannerPrincipalOf(staff: Principal | undefined, device: ScannerDeviceRecord, role: ScannerStaffRole | 'scanner_device', session: ScannerSessionAnswer | undefined): Principal {
  return {
    accountId: staff ? staff.accountId : device.deviceId,
    sessionId: staff ? staff.sessionId : '',
    aud: 'scanner',
    scopes: staff ? staff.scopes : [],
    role,
    deviceId: device.deviceId,
    tenantId: device.promoterId,
    ...(session?.eventId ? { eventId: session.eventId } : {}),
    ...(session?.assignmentId ? { assignmentId: session.assignmentId } : {}),
    ...(session?.validFromMs !== undefined ? { staffValidFromMs: session.validFromMs } : {}),
    ...(session?.validUntilMs !== undefined ? { staffValidUntilMs: session.validUntilMs } : {}),
    ...(session?.proxy !== undefined ? { proxy: session.proxy } : {}),
  };
}

/**
 * 스캐너 경로의 기기 증명·세션 판정(GAT-170, offline-gate §6.1). AuthGuard가 스태프 토큰의 신원을 판정한 뒤에 돈다.
 * - `@ScannerAuth()`가 없는 처리기는 그대로 통과한다.
 * - 증명·기기·세션이 하나라도 틀리면 401/403이고, 판정에 닿지 못하면 503이다.
 * - 통과하면 principal의 role·deviceId·tenantId와 요청 맥락의 scannerDevice를 채운다.
 */
@Injectable()
export class ScannerGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(AUTH_STATE) private readonly state: AuthState,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (ctx.getType() !== 'http') return true;
    const options = this.reflector.getAllAndOverride<ScannerAuthOptions | undefined>(SCANNER_AUTH_METADATA, [ctx.getHandler(), ctx.getClass()]);
    if (!options) return true;
    const scanner = this.state.scanner;
    // 시작 확인이 막으므로 오지 않는다. 와도 닫는다
    if (!scanner) throw new Error('스캐너 인증 포트가 없다(createService의 scanner)');
    try {
      return await this.judge(ctx, options, scanner);
    } catch (e) {
      // 거절·판정 불가마다 이유 이름표 하나(O-T37 ⑨). 기록이 던져도 응답은 그대로다
      const reason = rejectionOf(e);
      if (reason !== undefined) {
        try {
          scanner.wiring.onRejected?.(reason);
        } catch {
          // ignore
        }
      }
      throw e;
    }
  }

  private async judge(ctx: ExecutionContext, options: ScannerAuthOptions, scanner: ScannerAuthState): Promise<boolean> {
    const http = ctx.switchToHttp();
    const request = http.getRequest<FastifyRequest>();
    const reply = http.getResponse<FastifyReply>();
    const principal = requestContext()?.principal;
    const authorization = singleHeader(request.headers.authorization);
    // \s+와 (.+)가 공백에서 겹치면 긴 공백 머리에서 되짚기가 늘어난다(CodeQL js/polynomial-redos).
    // DPoP 접근 토큰은 공백 없는 한 토큰이므로 \S+로 못 박는다.
    const token = /^DPoP[ \t]+(\S+)$/i.exec(authorization ?? '')?.[1];
    const tokenAttached = authorization !== undefined;
    const deviceOnly = options.token === 'none' || (options.token === 'optional' && !tokenAttached);

    if (!deviceOnly) {
      if (!principal || principal.aud !== 'scanner') throw tokenRejected(reply);
      if (!token) throw tokenRejected(reply);
    } else if (tokenAttached) {
      // 기기만 증명하는 경로에 사용자 토큰을 붙이면 대체 경로로 쓰지 못하게 거절한다.
      throw tokenRejected(reply);
    }

    const mtlsThumbprint = mtlsThumbprintOf(request, reply, options.mtls === false ? undefined : scanner.wiring.mtls, deviceOnly);

    const expectedJkt = singleHeader(request.headers['x-user-jkt']);
    const forwardedAth = singleHeader(request.headers['x-user-ath']);
    const computedAth = token === undefined ? undefined : athOf(token);
    if (mtlsThumbprint === undefined) {
      if (!deviceOnly) {
        if (!expectedJkt) throw tokenRejected(reply);
        if (forwardedAth !== undefined && forwardedAth !== computedAth) throw tokenRejected(reply);
      } else if (expectedJkt !== undefined || forwardedAth !== undefined) {
        throw tokenRejected(reply);
      }
    }

    let verified: { jkt: string; jti: string };
    if (mtlsThumbprint !== undefined) {
      verified = { jkt: mtlsThumbprint, jti: 'mtls' };
    } else {
      const proof = singleHeader(request.headers.dpop);
      if (!proof) throw rejected('proof_missing', scannerUnauthorized(reply, 'invalid_dpop_proof'));
      try {
        verified = await verifyDpopProof({
          proof,
          method: request.method,
          url: requestUrlOf(request, scanner.wiring.publicOrigin),
          ...(deviceOnly
            ? { requireAth: false }
            : { accessToken: token!, expectedAth: forwardedAth ?? computedAth!, expectedJkt: expectedJkt! }),
          clock: this.state.clock,
          replay: scanner.wiring.replay,
        });
      } catch (e) {
        if (e instanceof DpopRejected) throw rejected(e.reason, scannerUnauthorized(reply, 'invalid_dpop_proof'));
        throw e;
      }
    }

    const device = await scanner.deviceByThumbprint(verified.jkt);
    if (!device) throw rejected('device_unregistered', new ProblemError({ type: 'device-unregistered', status: 403, title: '등록되지 않은 스캐너 기기입니다' }));
    // 인증서 지문으로 찾은 기기는 MTLS_CERT, DPoP 키 지문으로 찾은 기기는 DEVICE_KEY여야 한다(다른 지문·다른 종류 거절).
    if (device.credentialType !== undefined && device.credentialType !== (mtlsThumbprint !== undefined ? 'MTLS_CERT' : 'DEVICE_KEY')) {
      throw tokenRejected(reply);
    }
    if (device.status !== 'ACTIVE') throw rejected('device_revoked', new ProblemError({ type: 'device-revoked', status: 403, title: '폐기된 스캐너 기기입니다' }));
    // 마지막 연락 시각은 관측용이라 실패해도 요청을 막지 않는다.
    try {
      await scanner.wiring.devices.touch?.(device.deviceId, this.state.clock.now());
    } catch {
      // ignore
    }

    const policy = this.reflector.getAllAndOverride<RolesPolicy | undefined>(ROLES_METADATA, [ctx.getHandler(), ctx.getClass()]);
    let role: ScannerStaffRole | 'scanner_device';
    let session: ScannerSessionAnswer | undefined;
    if (deviceOnly) {
      role = 'scanner_device';
      if (policy && !policy.roles.includes(role)) throw rejected('role', new ForbiddenException());
    } else {
      session = await scanner.sessionOf(principal!.sessionId, device.deviceId);
      // 5초 캐시가 다른 회차의 세션 답을 들고 있으면(회차가 바뀐 뒤) 경로 회차와 견주기 전에 한 번 다시 확인한다.
      // 그대로 쓰면 맞는 회차의 요청도 '회차 다름' 403이 된다. 캐시가 맞으면 부르지 않는다
      const pathEventId = (request.params as Record<string, unknown> | undefined)?.eventId;
      if (typeof pathEventId === 'string' && session.valid && session.eventId !== undefined && session.eventId !== pathEventId) {
        session = await scanner.sessionOf(principal!.sessionId, device.deviceId, { refresh: true });
      }
      if (!session.valid || !session.role) throw rejected('session', scannerUnauthorized(reply, 'invalid_token'));
      if (policy && !policy.roles.includes(session.role)) throw rejected('role', new ForbiddenException());
      role = session.role;
    }

    const rc = requestContext();
    if (rc) {
      rc.principal = scannerPrincipalOf(deviceOnly ? undefined : principal, device, role, session);
      const eventId = session?.eventId;
      rc.scannerDevice = { deviceId: device.deviceId, jkt: verified.jkt, ...(mtlsThumbprint !== undefined ? { mtls: true } : {}), ...(eventId ? { eventId } : {}) };
    }
    return true;
  }
}

/** 시작 때 모든 처리기의 허용 역할을 확인한다(AZ-T1). 하나라도 틀리면 앱 초기화가 실패한다 */
@Injectable()
export class RolesCheck implements OnApplicationBootstrap {
  constructor(
    private readonly discovery: DiscoveryService,
    private readonly scanner: MetadataScanner,
    @Inject(AUTH_STATE) private readonly state: AuthState,
  ) {}

  onApplicationBootstrap(): void {
    const problems: string[] = [];
    const identityHandlers: string[] = [];
    for (const wrapper of this.discovery.getControllers()) {
      const metatype = wrapper.metatype as Type<unknown> | undefined;
      if (!metatype?.prototype) continue;
      const classPolicy = Reflect.getMetadata(ROLES_METADATA, metatype) as RolesPolicy | undefined;
      for (const name of this.scanner.getAllMethodNames(metatype.prototype)) {
        const fn = (metatype.prototype as Record<string, unknown>)[name] as object;
        if (Reflect.getMetadata(PATH_METADATA, fn) === undefined || Reflect.getMetadata(METHOD_METADATA, fn) === undefined) continue;
        const where = `${metatype.name}.${name}`;
        const policy = (Reflect.getMetadata(ROLES_METADATA, fn) as RolesPolicy | undefined) ?? classPolicy;
        if (!policy) {
          problems.push(`${where}: 허용 역할(@Roles)이 없다`);
          continue;
        }
        // 게이트웨이 신원 머리(X-Session-Id)를 받는 처리기: 종료 세션 목록이 막아야 한다(ADR-0333 결정 1·3)
        if (policy.roles.some((r) => r !== 'public')) identityHandlers.push(where);
        problems.push(...this.handlerProblems(policy, metatype, fn).map((p) => `${where}: ${p}`));
      }
    }
    if (problems.length) throw new Error(`허용 역할 확인 실패(AZ-T1):\n- ${problems.join('\n- ')}`);
    this.state.identityHandlers.splice(0, this.state.identityHandlers.length, ...identityHandlers);
  }

  /** 처리기 하나의 역할과 데코레이터·포트가 맞는지 본다. 어긋난 것을 글로 돌려준다(없으면 빈 배열) */
  private handlerProblems(policy: RolesPolicy, metatype: Type<unknown>, fn: object): string[] {
    const problems: string[] = [];
    const scannerAuth = (Reflect.getMetadata(SCANNER_AUTH_METADATA, fn) as ScannerAuthOptions | undefined) ?? (Reflect.getMetadata(SCANNER_AUTH_METADATA, metatype) as ScannerAuthOptions | undefined);
    for (const r of policy.roles) {
      if (!(ROLE_VALUES as readonly string[]).includes(r)) problems.push(`표에 없는 역할 값 ${r}`);
      else if (hasAudience(r, 'scanner') && !this.state.scanner) {
        problems.push(`현장 스태프·기기 역할 ${r}은 기기 증명과 함께 판정한다(createService의 scanner 포트가 없다)`);
      }
    }
    if (policy.roles.some((r) => hasAudience(r, 'scanner')) && !scannerAuth) {
      problems.push('현장 스태프 역할을 단 처리기에는 @ScannerAuth()가 있어야 한다');
    }
    if (scannerAuth && !this.state.scanner) {
      problems.push('@ScannerAuth()의 기기·세션 포트가 없다(createService의 scanner)');
    }
    if (Reflect.getMetadata(IDEMPOTENCY_KEY_BY_MODULE, fn) === true && Reflect.getMetadata(IDEMPOTENT_METADATA, fn) === undefined) {
      problems.push('계약이 Idempotency-Key를 요구하는데 @Idempotent가 없다(머리 스키마는 이 키를 보지 않는다, guidelines §4)');
    }
    const purchaseSigned = Reflect.getMetadata(PURCHASE_SIGNED_METADATA, fn) === true;
    if (Reflect.getMetadata(PURCHASE_SIGNATURE_BY_MODULE, fn) === true && !purchaseSigned) {
      problems.push('계약이 X-Purchase-Seq·X-Purchase-Mac을 요구하는데 @PurchaseSigned()가 없다(머리 스키마는 이 둘을 보지 않는다, ADR-0050 결정 8)');
    }
    if (purchaseSigned && policy.roles.includes('public')) {
      problems.push('공개 역할을 허용한 처리기에는 @PurchaseSigned()를 달 수 없다(구매 세션은 팬 신원에 묶인다)');
    }
    if (purchaseSigned && !this.state.purchase.sessions && this.state.requireAdminAuthz) {
      problems.push('@PurchaseSigned()의 구매 세션 포트(createService의 purchaseSessions)가 없다');
    }
    if (Reflect.getMetadata(IDEMPOTENT_METADATA, fn) !== undefined && policy.roles.includes('public')) {
      problems.push('공개 역할을 허용한 처리기에는 @Idempotent를 달 수 없다(멱등 범위에 계정이 필요하다, guidelines §4)');
    }
    const admin = policy.roles.some((r) => hasAudience(r, 'partner') || hasAudience(r, 'ops'));
    if (admin && !this.state.adminAuthz && this.state.requireAdminAuthz) {
      problems.push('관리 역할을 판정할 identity 조회(createService의 adminAuthz)가 없다');
    }
    // 파트너 역할 처리기가 있는데 테넌트 한도 가드가 없으면 운영에서 조용히 한도가 꺼진다. local·ci 밖은 시작을 막는다(BAT-173)
    const partnerRole = policy.roles.some((r) => hasAudience(r, 'partner'));
    if (partnerRole && !this.state.tenantRateLimit && this.state.requireAdminAuthz && this.state.requireTenantRateLimit) {
      problems.push('파트너 역할을 단 처리기인데 테넌트 한도 가드(createService의 tenantRateLimit)가 없다');
    }
    return problems;
  }
}
