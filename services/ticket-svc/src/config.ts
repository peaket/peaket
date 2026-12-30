// ticket-svc 설정(BUILD_ORDER HOT-160). 값은 환경 변수에서만 읽는다.
// local·ci·demo는 시험 기본값을 허용하지만, staging·prod에서 공유 Redis·identity 주소·서명 비밀·팬 공개키 묶음 주소가 빠지면
// 파드마다 값이 갈라지거나 모든 요청이 403이 되므로 여기서 시작을 막는다.
import { publicOriginFromEnv, scannerPwaOriginFromEnv } from '@peaket/platform';

export const DEFAULT_TICKET_GRPC_PORT = 50052;
export const TICKET_DB_POOL_MAX = 16;

export interface TicketServiceConfig {
  readonly databaseUrl: string;
  readonly grpcHost: string;
  readonly grpcPort: number;
  /** 스캐너 세션 확인·관제 역할 판정에 쓰는 identity gRPC 주소. 없으면 스캐너 경로는 503, 관제 경로는 401로 닫힌다 */
  readonly identityGrpcUrl?: string;
  /** 등록 코드·DPoP jti 저장소(운영 필수). 없으면 프로세스 메모리(파드 하나에서만 유효) */
  readonly redisUrl?: string;
  /** 오프라인 스냅샷 허용 최대 시간(ms). 기본 24시간 [가정] */
  readonly scannerMaxOfflineMs: number;
  /** 스캐너 앱 최소 지원 판. 이보다 낮은 앱은 근무 준비에서 막고 새 판을 받게 한다 */
  readonly scannerMinAppVersion: string;
  /** core-svc 내부 HTTP 주소(회차 판매·입장 창). 없으면 근무 준비가 창을 비우고 OUT 배치는 503이다 */
  readonly coreHttpUrl?: string;
  /** ops-svc internal 경보 경로(O-T20 신선도 SEV2). 없으면 신선도 경보를 내지 않는다 */
  readonly opsHttpUrl?: string;
  /** ops-svc internal 경로의 x-peaket-internal-token */
  readonly internalToken?: string;
  /** mTLS 선택지 PoC: 게이트웨이만 아는 머리 비밀 값. 없으면 mTLS 머리를 믿지 않는다 */
  readonly scannerMtlsSecret?: string;
  /** 게이트웨이 공개 출처(PEAKET_PUBLIC_ORIGIN). 있으면 DPoP htu를 이 값으로 만든다(C2-09) */
  readonly publicOrigin?: string;
  /** 스캐너 PWA 출처(PEAKET_SCANNER_PWA_ORIGIN). 기기 등록·스캔 올리기의 Origin과 정확히 같아야 한다(O-T35). 없거나 비면 운영 기본 출처 */
  readonly scannerPwaOrigin: string;
  /** 받는 사람 참조(recipientRef) HMAC 비밀. local·ci는 기본값, 그 밖은 필수다 */
  readonly transferRefSecret: string;
  /** 팬 재인증 토큰 공개키 묶음 주소. 없으면 local·ci는 닫힌 대역(늘 403), 그 밖은 시작하지 않는다 */
  readonly identityFanJwksUrl?: string;
  /** 팬 재인증 토큰 발급자. 주소가 있을 때 local·ci만 기본값을 쓴다 */
  readonly identityIssuer?: string;
}

export function loadTicketServiceConfig(env: Record<string, string | undefined>): TicketServiceConfig {
  const databaseUrl = env.PEAKET_DATABASE_URL;
  if (!databaseUrl) throw new Error('PEAKET_DATABASE_URL이 없다(비밀 관리에서 받는다)');
  const test = isTestEnv(env);
  const identityGrpcUrl = env.PEAKET_IDENTITY_GRPC_URL;
  const redisUrl = env.PEAKET_TICKET_REDIS_URL;
  const publicOrigin = publicOriginFromEnv(env);
  // staging·prod에서 메모리 저장소로 떨어지면 파드마다 등록 코드·jti가 갈라져 재사용이 열린다. 시작을 막는다
  if (!test && !identityGrpcUrl) throw new Error('PEAKET_IDENTITY_GRPC_URL이 없다(스캐너 세션·관제 역할 판정에 필요하다)');
  if (!test && !redisUrl) throw new Error('PEAKET_TICKET_REDIS_URL이 없다(등록 코드·DPoP jti를 공유해야 한다)');
  // 받는 사람 참조 서명 비밀: 없으면 운영에서 모든 참조가 확인 실패한다. local·ci만 고정 시험 값을 쓴다
  const transferRefSecret = nonBlank(env.PEAKET_TRANSFER_REF_SECRET);
  if (!test && transferRefSecret === undefined) throw new Error('PEAKET_TRANSFER_REF_SECRET이 없다(양도 받는 사람 참조 서명에 필요하다)');
  const identityFanJwksUrl = nonBlank(env.PEAKET_IDENTITY_FAN_JWKS_URL);
  const identityIssuer = nonBlank(env.PEAKET_IDENTITY_ISSUER);
  // 팬 JWKS 주소가 없으면 운영에서 모든 양도가 403이다. 시작을 막는다(GAT-055, BAT-410 RV-05)
  if (!test && identityFanJwksUrl === undefined) throw new Error('PEAKET_IDENTITY_FAN_JWKS_URL이 없다(양도·돌려주기 재인증 토큰을 확인할 팬 공개키 묶음 주소다. 없으면 모든 양도가 403이다)');
  if (!test && identityFanJwksUrl !== undefined && identityIssuer === undefined) throw new Error('PEAKET_IDENTITY_FAN_JWKS_URL은 있는데 PEAKET_IDENTITY_ISSUER가 없다(기본값 발급자로 뜨면 양도가 늘 403일 수 있다)');
  return {
    databaseUrl,
    grpcHost: env.PEAKET_GRPC_HOST ?? '0.0.0.0',
    grpcPort: grpcPortOf(env.PEAKET_GRPC_PORT, test),
    ...(identityGrpcUrl ? { identityGrpcUrl } : {}),
    ...(redisUrl ? { redisUrl } : {}),
    scannerMaxOfflineMs: scannerMaxOfflineMsOf(env.PEAKET_SCANNER_MAX_OFFLINE_MS),
    scannerMinAppVersion: scannerMinAppVersionOf(env.PEAKET_SCANNER_MIN_APP_VERSION),
    ...(env.PEAKET_CORE_HTTP_URL ? { coreHttpUrl: env.PEAKET_CORE_HTTP_URL } : {}),
    ...(env.PEAKET_OPS_HTTP_URL ? { opsHttpUrl: env.PEAKET_OPS_HTTP_URL } : {}),
    ...(env.PEAKET_INTERNAL_TOKEN ? { internalToken: env.PEAKET_INTERNAL_TOKEN } : {}),
    ...(env.PEAKET_SCANNER_MTLS_SECRET ? { scannerMtlsSecret: env.PEAKET_SCANNER_MTLS_SECRET } : {}),
    ...(publicOrigin ? { publicOrigin } : {}),
    scannerPwaOrigin: scannerPwaOriginFromEnv(env),
    // local·ci 밖에서 비었으면 위에서 이미 시작을 막았다. 기본값은 local·ci에서만 쓰인다
    transferRefSecret: transferRefSecret ?? DEFAULT_LOCAL_TRANSFER_SECRET,
    ...(identityFanJwksUrl !== undefined ? { identityFanJwksUrl } : {}),
    ...(identityIssuer !== undefined ? { identityIssuer } : {}),
  };
}

/** 매표소 종이 표를 읽는 첫 앱 판(ADR-0648). 그 앞 앱은 종이 표를 모두 거절한다 */
export const DEFAULT_SCANNER_MIN_APP_VERSION = '1.5.0';

/** local·ci의 받는 사람 참조 서명 비밀 [가정]. 운영은 PEAKET_TRANSFER_REF_SECRET(Secrets Manager)이다 */
const DEFAULT_LOCAL_TRANSFER_SECRET = 'peaket-local-transfer-ref-secret';

/** 앞뒤 공백을 뗀 값. 없거나 공백뿐이면 undefined */
function nonBlank(raw: string | undefined): string | undefined {
  return raw?.trim() || undefined;
}

function scannerMaxOfflineMsOf(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === '') return 24 * 60 * 60_000;
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < 1) throw new Error('PEAKET_SCANNER_MAX_OFFLINE_MS가 올바르지 않다(1 이상 밀리초)');
  return n;
}

function scannerMinAppVersionOf(raw: string | undefined): string {
  const version = nonBlank(raw) ?? DEFAULT_SCANNER_MIN_APP_VERSION;
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('PEAKET_SCANNER_MIN_APP_VERSION이 올바르지 않다(예: 1.5.0)');
  return version;
}

function isTestEnv(env: Record<string, string | undefined>): boolean {
  const v = env.PEAKET_ENV;
  return v === undefined || v === 'local' || v === 'ci' || v === 'demo';
}

function grpcPortOf(raw: string | undefined, test: boolean): number {
  if (raw === undefined || raw.trim() === '') return DEFAULT_TICKET_GRPC_PORT;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > 65535 || (!test && n === 0)) throw new Error('PEAKET_GRPC_PORT가 올바르지 않다(1~65535, local·ci는 0=임의 포트)');
  return n;
}
