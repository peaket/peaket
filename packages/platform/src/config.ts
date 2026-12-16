// 시작 설정 검사(ASVS v5.0.0-13.4.2, ADR-0081, docs/api/guidelines.md §2, openspec 변경 add-service-template 결정 3).
// 잘못된 설정은 시작을 막는다. 환경 이름이 없으면 운영으로 본다(닫힘 실패).
import { DEFAULT_MAX_DEADLINE_MS } from './deadline.js';

export const PEAKET_ENVS = ['local', 'ci', 'demo', 'staging', 'prod'] as const;
export type PeaketEnv = (typeof PEAKET_ENVS)[number];
/** 운영으로 보는 PEAKET_ENV 값. 정본은 prod·staging이고, production은 옛 이름 호환이다(새 배포는 prod를 쓴다) */
export const PRODUCTION_PEAKET_ENVS = ['prod', 'staging', 'production'] as const;
/** Problem의 debug 확장을 켤 수 있는 환경 */
export const DEBUG_ERRORS_ALLOWED: readonly PeaketEnv[] = ['local', 'ci'];

export interface PlatformConfig {
  env: PeaketEnv;
  debugErrors: boolean;
  /** 앱 요청을 받는 포트 */
  port: number;
  /** 지표(/metrics)를 내는 관리 포트. 앱 포트와 달라야 한다(ASVS v5.0.0-13.4.5) */
  managementPort: number;
  /** 받은 남은 시간의 상한(밀리초, guidelines §5) */
  maxDeadlineMs: number;
  /** 배포한 판(PEAKET_VERSION, 없으면 unknown). 정규 로그 줄의 version */
  version: string;
  /** 서비스 로거 수준(PEAKET_LOG_LEVEL). 정규 로그 줄은 이 값과 관계없이 info부터 낸다 */
  logLevel: LogLevelName;
  /** 정상 줄 표본 비율 'N건에 1건'의 처음 값(PEAKET_LOG_SAMPLE_ONE_IN, 기본 10 = 평시 10%) */
  sampleOneIn: number;
  /** 경로에 SLO 지연을 적지 않았을 때의 기준(PEAKET_LOG_SLO_LATENCY_MS, 기본 NFR-011의 500ms). 넘은 요청은 전수로 남긴다 */
  defaultSloLatencyMs: number;
  /** 서비스 사이 gRPC 부하 분산 프로필(PEAKET_GRPC_LB_PROFILE, 기본 service. headless-round-robin은 local·ci만, guidelines §5) */
  grpcLbProfile: GrpcLbProfile;
  /** 업무 gRPC 포트(PEAKET_GRPC_PORT, 기본 DEFAULT_GRPC_PORT). 1~65535 정수이고 0(빈 포트)은 local·ci 시험에서만 받는다(BUILD_ORDER BAS-080) */
  grpcPort: number;
}

/** 업무 gRPC 포트 기본값 [가정](BUILD_ORDER PRF-020이 identity-svc에 둔 값을 공용 설정으로 옮겼다, BAS-080) */
export const DEFAULT_GRPC_PORT = 50051;
/** PEAKET_GRPC_PORT=0(빈 포트)을 받는 환경. 시험이 띄운 포트를 읽을 때만 쓴다(payment-svc·ticket-svc 설정과 같은 규칙) */
export const GRPC_PORT_ZERO_ALLOWED: readonly PeaketEnv[] = ['local', 'ci'];

/** gRPC 부하 분산 프로필(ADR-0082 결정 4). headless-round-robin은 메시(mesh)가 없는 로컬 측정 전용이다 */
export const GRPC_LB_PROFILES = ['service', 'headless-round-robin'] as const;
export type GrpcLbProfile = (typeof GRPC_LB_PROFILES)[number];
/** headless-round-robin을 받는 환경(운영 오버레이 검사 D-T28보다 앞의 막이) */
export const HEADLESS_ROUND_ROBIN_ALLOWED: readonly PeaketEnv[] = ['local', 'ci'];

/** 브로커 주소(PEAKET_KAFKA_BROKERS) 없이 제어 토픽 소비를 끄고 떠도 되는 환경(kafkaAuthFromEnv가 평문을 허락하는 환경과 같다, ADR-0333 결정 2·ADR-0334 결정 2) */
export const CONTROL_SYNC_OPTIONAL_ENVS: readonly PeaketEnv[] = ['local', 'ci'];

/**
 * 제어 토픽 소비(`@peaket/platform/stream-worker`의 startServiceControlSync)가 꼭 있어야 하는지. 브로커 주소가 있거나
 * local·ci가 아니면(PEAKET_ENV 없음 포함) true다. controlSyncConfigFromEnv도 이 판정을 쓴다.
 * 서비스 시작 파일은 false일 때만 그 하위 내보내기(Kafka 네이티브 모듈)를 싣지 못해도 경고로 넘기고 뜬다(ADR-0249 결정 4와 같은 꼴)
 */
export function controlSyncRequired(env: Record<string, string | undefined>): boolean {
  if (env.PEAKET_KAFKA_BROKERS?.trim()) return true;
  const peaketEnv = env.PEAKET_ENV;
  return peaketEnv === undefined || !(CONTROL_SYNC_OPTIONAL_ENVS as readonly string[]).includes(peaketEnv);
}

export const LOG_LEVELS = ['trace', 'debug', 'info', 'warn', 'error', 'fatal'] as const;
export type LogLevelName = (typeof LOG_LEVELS)[number];

export class PlatformConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PlatformConfigError';
  }
}

type Env = Record<string, string | undefined>;

/** NODE_ENV=production이거나 PEAKET_ENV가 운영(prod·staging·production)이면 참. fake·대역 어댑터를 켜면 안 되는 환경 판정(SEC-07) */
export function isProductionLikeEnv(env: Env): boolean {
  return env.NODE_ENV === 'production' || (env.PEAKET_ENV !== undefined && (PRODUCTION_PEAKET_ENVS as readonly string[]).includes(env.PEAKET_ENV));
}

function port(env: Env, name: string, fallback: number): number {
  const v = env[name];
  if (v === undefined || v === '') return fallback;
  if (!/^\d{1,5}$/.test(v) || Number(v) > 65535) throw new PlatformConfigError(`${name}은(는) 0~65535의 포트 번호여야 한다: ${v}`);
  return Number(v);
}

/**
 * 환경 변수를 읽어 시작 설정을 만들고 검사한다. 값이 틀리면 PlatformConfigError를 던져 시작을 막는다.
 * PEAKET_ENV가 없으면 운영(prod)으로 본다(닫힘 실패).
 */
export function loadPlatformConfig(env: Env): PlatformConfig {
  const rawEnv = env.PEAKET_ENV;
  if (rawEnv !== undefined && rawEnv !== '' && !(PEAKET_ENVS as readonly string[]).includes(rawEnv)) {
    throw new PlatformConfigError(`PEAKET_ENV는 ${PEAKET_ENVS.join('·')} 가운데 하나여야 한다: ${rawEnv}`);
  }
  const peaketEnv = (rawEnv || 'prod') as PeaketEnv;

  const rawDebug = env.PEAKET_DEBUG_ERRORS;
  if (rawDebug !== undefined && rawDebug !== '' && rawDebug !== 'true' && rawDebug !== 'false') {
    throw new PlatformConfigError(`PEAKET_DEBUG_ERRORS는 true·false 가운데 하나여야 한다: ${rawDebug}`);
  }
  const debugErrors = rawDebug === 'true';
  if (debugErrors && !DEBUG_ERRORS_ALLOWED.includes(peaketEnv)) {
    throw new PlatformConfigError(
      `PEAKET_DEBUG_ERRORS=true는 ${DEBUG_ERRORS_ALLOWED.join('·')}에서만 켤 수 있다(지금 ${rawEnv ? peaketEnv : '환경 없음(운영으로 봄)'}, ASVS v5.0.0-13.4.2)`,
    );
  }

  const appPort = port(env, 'PORT', 8080);
  const managementPort = port(env, 'PEAKET_MANAGEMENT_PORT', 9464);
  if (appPort !== 0 && appPort === managementPort) throw new PlatformConfigError(`앱 포트와 관리 포트가 같다: ${appPort}`);

  const rawMax = env.PEAKET_MAX_DEADLINE_MS;
  let maxDeadlineMs = DEFAULT_MAX_DEADLINE_MS;
  if (rawMax !== undefined && rawMax !== '') {
    if (!/^[1-9]\d{0,8}$/.test(rawMax)) throw new PlatformConfigError(`PEAKET_MAX_DEADLINE_MS는 양의 정수(밀리초)여야 한다: ${rawMax}`);
    maxDeadlineMs = Number(rawMax);
  }
  const version = env.PEAKET_VERSION || 'unknown';
  const rawLevel = env.PEAKET_LOG_LEVEL;
  if (rawLevel !== undefined && rawLevel !== '' && !(LOG_LEVELS as readonly string[]).includes(rawLevel)) {
    throw new PlatformConfigError(`PEAKET_LOG_LEVEL은 ${LOG_LEVELS.join('·')} 가운데 하나여야 한다: ${rawLevel}`);
  }
  const logLevel = (rawLevel || 'info') as LogLevelName;
  const sampleOneIn = positiveInt(env, 'PEAKET_LOG_SAMPLE_ONE_IN', 10);
  const defaultSloLatencyMs = positiveInt(env, 'PEAKET_LOG_SLO_LATENCY_MS', 500);
  const rawLb = env.PEAKET_GRPC_LB_PROFILE;
  if (rawLb !== undefined && rawLb !== '' && !(GRPC_LB_PROFILES as readonly string[]).includes(rawLb)) {
    throw new PlatformConfigError(`PEAKET_GRPC_LB_PROFILE는 ${GRPC_LB_PROFILES.join('·')} 가운데 하나여야 한다: ${rawLb}`);
  }
  const grpcLbProfile = (rawLb || 'service') as GrpcLbProfile;
  if (grpcLbProfile === 'headless-round-robin' && !HEADLESS_ROUND_ROBIN_ALLOWED.includes(peaketEnv)) {
    throw new PlatformConfigError(
      `PEAKET_GRPC_LB_PROFILE=headless-round-robin은 ${HEADLESS_ROUND_ROBIN_ALLOWED.join('·')}에서만 쓴다(지금 ${rawEnv ? peaketEnv : '환경 없음(운영으로 봄)'}, 메시 웨이포인트를 건너뛴다, ADR-0082)`,
    );
  }
  const grpcPort = grpcPortOf(env.PEAKET_GRPC_PORT, GRPC_PORT_ZERO_ALLOWED.includes(peaketEnv));
  return { env: peaketEnv, debugErrors, port: appPort, managementPort, maxDeadlineMs, version, logLevel, sampleOneIn, defaultSloLatencyMs, grpcLbProfile, grpcPort };
}

/** 없거나 비면 기본값. 숫자만 받는다(부호·소수점·지수 표기 거절). 틀리면 시작 실패다 */
function grpcPortOf(raw: string | undefined, allowZero: boolean): number {
  if (raw === undefined || raw === '') return DEFAULT_GRPC_PORT;
  const n = Number(raw);
  if (!/^\d{1,5}$/.test(raw) || n > 65_535 || (n === 0 && !allowZero)) {
    throw new PlatformConfigError(`PEAKET_GRPC_PORT는 1~65535의 포트 번호여야 한다(0은 ${GRPC_PORT_ZERO_ALLOWED.join('·')} 시험에서만): ${raw}`);
  }
  return n;
}

function positiveInt(env: Env, name: string, fallback: number): number {
  const v = env[name];
  if (v === undefined || v === '') return fallback;
  if (!/^[1-9]\d{0,8}$/.test(v)) throw new PlatformConfigError(`${name}은(는) 양의 정수여야 한다: ${v}`);
  return Number(v);
}
