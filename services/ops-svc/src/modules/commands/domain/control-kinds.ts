// 제어 gRPC로 보내는 운영 명령의 종류·범위·받는 쪽·바라는 상태(F-02-1 OPS-300, ADR-0365 결정 2, docs/features/control-tower.md §3·§5).
// 명령 1·2·3·7·11(카탈로그)과 판매 중지·재개(1회 실행)가 대상이다. 명령 6의 결제 갈래 둘(대체 결제사 전환 PAYMENT_PG_FALLBACK, 해제 PAYMENT_ENTRY_RELEASE)은
// F-02-2(ADR-0366)가 더했다: 명령 6은 params.mode로 종류가 갈리고, 다른 모드는 제어 gRPC로 보내지 않는다(F-02-6).
// 주소는 여기서 정하지 않는다(대상 찾기 포트 ControlTargets, 결정 3). 명령 값에서 주소를 읽지 않는다(ASVS 1.3.6).
// 이 파일은 프레임워크를 모른다.
import { isEntryReleaseParams, SAFETY_LIMITS, type Command, type CommandType } from './command.js';
import { CommandInputRejected, isPgFallbackParams } from './command-params.js';
import { isStateDegradedParams } from './degraded-modes.js';
import { entryReleaseStates, pgSwitchDesiredStates, pgSwitchOffStates, type PgSwitchRoutes } from './pg-switch.js';
import type { PgName } from './ports.js';

/** 제어를 받는 서비스(대상 찾기 포트가 주소를 준다) */
export const CONTROL_SERVICES = ['purchase-svc', 'queue-svc', 'admission-ctrl', 'payment-svc'] as const;
export type ControlService = (typeof CONTROL_SERVICES)[number];

/** 전체 범위 이름(ApplyControlRequest.scope) */
export const CONTROL_SCOPE_PLATFORM = 'PLATFORM';

/** proto ControlKind 이름. 판 원장(control_version)의 종류 칸도 이 이름이다 */
export type ControlKindName =
  | 'CONTROL_KIND_ADMISSION_TARGET'
  | 'CONTROL_KIND_ADMISSION_PAUSE'
  | 'CONTROL_KIND_SALE_PAUSE'
  | 'CONTROL_KIND_LOBBY_BANNER'
  | 'CONTROL_KIND_AUTOMATION_STOP'
  | 'CONTROL_KIND_SALE_SUSPENSION'
  | 'CONTROL_KIND_PG_SWITCH'
  | 'CONTROL_KIND_ENTRY_PAUSE_RELEASE'
  | 'CONTROL_KIND_STATE_DEGRADED';

/** 명령 1의 수동 고정 만료: 지정 시각 + 15분(ADR-0226 결정 7) */
export const ADMISSION_TARGET_HOLD_MS = 15 * 60_000;

/** 받는 쪽 하나에 보낼 것(범위·종류·바라는 상태) */
export interface ControlDelivery {
  readonly service: ControlService;
  readonly scope: string;
  readonly kind: ControlKindName;
  readonly desiredStateJson: string;
}

/** 무엇을 보내나: 명령 적용(APPLY), 되돌림(REVERT), 명령 2 연장(EXTEND), 명령 2 만료(EXPIRE) */
export type ControlPhase = 'APPLY' | 'REVERT' | 'EXTEND' | 'EXPIRE';

const KIND_OF: Partial<Record<CommandType, ControlKindName>> = {
  ADMISSION_TARGET: 'CONTROL_KIND_ADMISSION_TARGET',
  ADMISSION_PAUSE: 'CONTROL_KIND_ADMISSION_PAUSE',
  KILL_SWITCH: 'CONTROL_KIND_SALE_PAUSE',
  LOBBY_BANNER: 'CONTROL_KIND_LOBBY_BANNER',
  AUTOMATION_STOP: 'CONTROL_KIND_AUTOMATION_STOP',
  SALE_STOP: 'CONTROL_KIND_SALE_SUSPENSION',
  SALE_RESUME: 'CONTROL_KIND_SALE_SUSPENSION',
};

/**
 * 명령 유형의 제어 종류(원장 종류). 제어 gRPC로 보내지 않는 유형은 undefined.
 * 명령 6은 params로 갈린다: PAYMENT_PG_FALLBACK은 PG_SWITCH, PAYMENT_ENTRY_RELEASE는 ENTRY_PAUSE_RELEASE, 그 밖의 모드는 undefined(ADR-0366 결정 1·8)
 */
export function controlKindOf(type: CommandType, params?: unknown): ControlKindName | undefined {
  if (type === 'DEGRADED_MODE') {
    if (isPgFallbackParams(type, params)) return 'CONTROL_KIND_PG_SWITCH';
    if (isEntryReleaseParams(type, params)) return 'CONTROL_KIND_ENTRY_PAUSE_RELEASE';
    if (isStateDegradedParams(type, params)) return 'CONTROL_KIND_STATE_DEGRADED';
    return undefined;
  }
  return KIND_OF[type];
}

/** 배경 작업이 보내고 받는 쪽 ack로 ACKED가 되는 카탈로그 명령(1·2·3·7·11, ADR-0365 결정 4)과 명령 6의 결제 갈래 둘(ADR-0366) */
export const DISPATCHED_CONTROL_TYPES: readonly CommandType[] = ['ADMISSION_TARGET', 'ADMISSION_PAUSE', 'KILL_SWITCH', 'LOBBY_BANNER', 'AUTOMATION_STOP'];
export const isDispatchedControl = (type: CommandType, params?: unknown): boolean =>
  DISPATCHED_CONTROL_TYPES.includes(type) || (type === 'DEGRADED_MODE' && controlKindOf(type, params) !== undefined);

const LOWER_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** 명령 7 문구 템플릿 ID(openapi NoticeTemplateCreate.templateId와 같은 꼴) */
export const LOBBY_BANNER_TEMPLATE_ID = /^[a-z][a-z0-9-]{2,39}$/;

/** 명령 7 공지 글 상한: 받는 쪽(queue-svc)이 받는 코드 포인트 수(ADR-0365 결정 2 표 7행 '1~500자 [가정]') */
export const LOBBY_BANNER_MAX_CODE_POINTS = 500;
const BANNER_BREAKS = /[\t\n\r]+/g;
const BANNER_CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
const BANNER_BIDI = /[‪-‮⁦-⁩]/;

/**
 * 승인된 템플릿 ko 문구를 대기 화면 공지 칸에 실을 글로 바꾼다(ADR-0424 결정 2). 공지는 한 줄이고 받는 쪽은 제어 문자를 받지 않으므로
 * 탭·줄바꿈·CR 묶음을 공백 하나로 바꾸고 앞뒤 공백을 지운 뒤 NFC로 맞춘다. 비었거나 500 코드 포인트를 넘거나 다른 제어·양방향 제어 문자가 남으면 undefined
 * (받는 쪽이 거절할 글을 접수에서 막는다)
 */
export function lobbyBannerTextOf(text: string): string | undefined {
  const banner = text.replace(BANNER_BREAKS, ' ').trim().normalize('NFC');
  const codePoints = [...banner].length;
  if (codePoints === 0 || codePoints > LOBBY_BANNER_MAX_CODE_POINTS || BANNER_CONTROL.test(banner) || BANNER_BIDI.test(banner)) return undefined;
  return banner;
}
const invalid = (why: string): never => {
  throw new CommandInputRejected('INVALID', why);
};
const eventOf = (v: unknown): string => (typeof v === 'string' && LOWER_UUID.test(v.toLowerCase()) ? v.toLowerCase() : invalid('eventId'));

/** scope·eventIds로 거는 범위: PLATFORM이면 PLATFORM 하나, EVENT면 중복 없이 정렬한 회차들(소문자) */
function platformOrEventsOf(p: Command['params']): string[] {
  if (p.scope === 'PLATFORM') return [CONTROL_SCOPE_PLATFORM];
  if (p.scope !== 'EVENT' || !Array.isArray(p.eventIds) || p.eventIds.length === 0) return invalid('eventIds');
  return [...new Set((p.eventIds as unknown[]).map(eventOf))].sort();
}

/**
 * 명령이 거는 범위(원장 행). 명령 3은 EVENT면 회차들, PLATFORM이면 PLATFORM 하나다. 명령 7은 회차가 없으면 PLATFORM이다.
 * @throws CommandInputRejected 범위 값이 꼴에 맞지 않음
 */
export function controlScopesOf(c: Pick<Command, 'type' | 'params'>): string[] {
  const p = c.params;
  switch (c.type) {
    case 'ADMISSION_TARGET':
    case 'ADMISSION_PAUSE':
    case 'SALE_STOP':
    case 'SALE_RESUME':
      return [eventOf(p.eventId)];
    case 'KILL_SWITCH':
      return platformOrEventsOf(p);
    case 'LOBBY_BANNER':
      return [p.eventId === undefined || p.eventId === null ? CONTROL_SCOPE_PLATFORM : eventOf(p.eventId)];
    case 'AUTOMATION_STOP':
      return [CONTROL_SCOPE_PLATFORM];
    case 'DEGRADED_MODE':
      // 명령 6 결제 갈래: EVENT면 회차마다(소문자), PLATFORM이면 PLATFORM 하나. 해제는 PLATFORM(ADR-0366 결정 1·8)
      if (isEntryReleaseParams(c.type, p)) return [CONTROL_SCOPE_PLATFORM];
      return isStateDegradedParams(c.type, p) || isPgFallbackParams(c.type, p) ? platformOrEventsOf(p) : [];
    default:
      return [];
  }
}

export interface ControlDeliveryTimes {
  /** 이 판을 처음 보낸 시각(명령 1 고정 만료·명령 2 만료의 기준) */
  readonly sentAtMs: number;
  /** 명령 2 연장의 새 만료(EXTEND만) */
  readonly expiresAtMs?: number;
  /** 명령 6 대체 결제사 전환을 켤 때(APPLY) 회차마다 갈 결제사·승인 상한(ResolvePgSwitch, ADR-0366 결정 5) */
  readonly pgRoutes?: PgSwitchRoutes;
  /** 명령 6 해제의 행위자(요청자 관리 계정 ID, ADR-0366 결정 9) */
  readonly actorAccountId?: string;
}

const json = (v: Record<string, unknown>): string => JSON.stringify(v);

/** 명령 6의 제어 갈래 셋(입장 멈춤 해제·상태 저하·대체 결제사 전환)이 보낼 것. 갈래마다 받는 단계가 다르다 */
function degradedDeliveriesOf(params: Command['params'], kind: ControlKindName, scopes: string[], phase: ControlPhase, times: ControlDeliveryTimes): ControlDelivery[] {
  if (kind === 'CONTROL_KIND_ENTRY_PAUSE_RELEASE') {
    if (phase !== 'APPLY') return invalid('not-revertible');
    const actor = times.actorAccountId;
    if (actor === undefined || actor === '') return invalid('actor');
    return entryReleaseStates([params.pg as PgName], actor);
  }
  if (kind === 'CONTROL_KIND_STATE_DEGRADED') {
    if (phase !== 'APPLY' && phase !== 'REVERT') return invalid('not-control');
    const desiredStateJson = json({ stateDegraded: phase === 'APPLY' });
    return scopes.map((scope) => ({ service: 'queue-svc', scope, kind, desiredStateJson }));
  }
  if (phase === 'REVERT') return pgSwitchOffStates(scopes);
  if (phase !== 'APPLY') return invalid('not-control');
  const toPg = typeof params.toPg === 'string' ? (params.toPg as PgName) : undefined;
  if (!times.pgRoutes) return invalid('pgRoutes');
  return pgSwitchDesiredStates(scopes, toPg, times.pgRoutes) ?? invalid('pgRoutes');
}

/**
 * 받는 쪽마다 보낼 것(ADR-0365 결정 2의 바라는 상태 꼴). 같은 판을 다시 보낼 때 같은 값이 나오도록 시각은 times에서만 읽는다.
 * - 1: admission-ctrl 리더. APPLY {"target", "untilMs": 보낸 시각 + 15분}, REVERT {"target": null, "resumeAtMs": 보낸 시각}
 * - 2: admission-ctrl 리더. APPLY {"paused": true, "expiresAtMs": 보낸 시각 + 10분}, EXTEND {"paused": true, "expiresAtMs": 새 만료}, REVERT·EXPIRE {"paused": false, "expiresAtMs": null}
 * - 3: purchase-svc·admission-ctrl·queue-svc 범위마다 {"paused": 참거짓}
 * - 7: queue-svc 범위 하나. APPLY {"banner": 접수 때 고정한 승인 템플릿 ko 문구(params.banner), "nextNotice": 다음 안내 시각과 네 언어 문장(골랐을 때만, ADR-0709)}, REVERT·EXPIRE {"banner": null}(ADR-0424 결정 1·2)
 * - 11: admission-ctrl 리더 PLATFORM {"stopped": 참거짓}
 * - 6 대체 결제사 전환: APPLY는 times.pgRoutes로 범위마다 payment-svc·admission-ctrl(domain/pg-switch.ts), REVERT는 끄기만(해제 둘은 부르는 쪽이 새 판으로 따로 보낸다)
 * - 6 해제: APPLY만 payment-svc PLATFORM {"pg", "actor": times.actorAccountId}. 되돌리지 않는다
 * @throws CommandInputRejected 명령 값이 꼴에 맞지 않음(배경 작업이 FAILED invalid-command로 남긴다)
 */
export function controlDeliveriesOf(c: Pick<Command, 'type' | 'params'>, phase: ControlPhase, times: ControlDeliveryTimes): ControlDelivery[] {
  const kind = controlKindOf(c.type, c.params);
  if (!kind || !isDispatchedControl(c.type, c.params)) return invalid('not-control');
  const scopes = controlScopesOf(c);
  const undo = phase === 'REVERT' || phase === 'EXPIRE';
  switch (c.type) {
    case 'ADMISSION_TARGET': {
      if (undo) return [{ service: 'admission-ctrl', scope: scopes[0]!, kind, desiredStateJson: json({ target: null, resumeAtMs: times.sentAtMs }) }];
      const target = c.params.target;
      if (typeof target !== 'number' || !Number.isSafeInteger(target) || target < 1) return invalid('target');
      return [{ service: 'admission-ctrl', scope: scopes[0]!, kind, desiredStateJson: json({ target, untilMs: times.sentAtMs + ADMISSION_TARGET_HOLD_MS }) }];
    }
    case 'ADMISSION_PAUSE': {
      if (undo) return [{ service: 'admission-ctrl', scope: scopes[0]!, kind, desiredStateJson: json({ paused: false, expiresAtMs: null }) }];
      const expiresAtMs = phase === 'EXTEND' ? (times.expiresAtMs ?? invalid('expiresAtMs')) : times.sentAtMs + SAFETY_LIMITS.admissionPauseMs;
      return [{ service: 'admission-ctrl', scope: scopes[0]!, kind, desiredStateJson: json({ paused: true, expiresAtMs }) }];
    }
    case 'KILL_SWITCH': {
      const state = json({ paused: !undo });
      return scopes.flatMap((scope) => (['purchase-svc', 'admission-ctrl', 'queue-svc'] as const).map((service) => ({ service, scope, kind, desiredStateJson: state })));
    }
    case 'LOBBY_BANNER': {
      if (undo) return [{ service: 'queue-svc', scope: scopes[0]!, kind, desiredStateJson: json({ banner: null }) }];
      // 접수 때 고정한 글(params.banner)만 싣는다(ADR-0424 결정 2). 보낼 때 템플릿을 다시 읽지 않아 재시도도 같은 글이다.
      // 고정한 글이 없거나 꼴이 틀리면 템플릿 ID를 공지 글로 보내지 않고 거절한다(RV-01)
      const fixed = c.params.banner;
      if (typeof fixed !== 'string' || lobbyBannerTextOf(fixed) !== fixed) return invalid('banner');
      const { nextNotice } = c.params;
      return [{ service: 'queue-svc', scope: scopes[0]!, kind, desiredStateJson: json({ banner: fixed, ...(nextNotice === undefined ? {} : { nextNotice }) }) }];
    }
    case 'AUTOMATION_STOP':
      return [{ service: 'admission-ctrl', scope: CONTROL_SCOPE_PLATFORM, kind, desiredStateJson: json({ stopped: !undo }) }];
    case 'DEGRADED_MODE':
      return degradedDeliveriesOf(c.params, kind, scopes, phase, times);
    default:
      return invalid('not-control');
  }
}
