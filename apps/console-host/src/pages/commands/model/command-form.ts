// SCR-030 운영 명령 작성 값 → 접수 본문, 모자란 칸, 화면 막힘, 멱등 키 묶음(F-03-4, F-03-7, OPS-390).
// 본문 칸은 openapi Command.params 설명의 것만 싣는다. 길이·범위·정규화 검사의 정본은 서버다(ADR-0340 결정 10).
// 막힘 글은 d5 §7.3 CMP-036 disabled 꼴, 휴대폰 막힘은 control-tower §12 '휴대폰·태블릿'. 화면 막힘은 편의이고 권한은 서버가 막는다(ASVS 8.3.1).
import { asnProblems, asnsOf, cidrProblems, splitList } from './block-list';

export type ConsoleRole = 'viewer' | 'operator' | 'commander' | (string & {});
export type ConsoleLayoutKind = 'phone' | 'tablet' | 'desktop';
export type CommandScope = 'EVENT' | 'PLATFORM';
export type PgName = 'TOSS' | 'PORTONE';
/** 해제 갈래의 결제사. SIMULATOR(결제사 흉내 서버)는 local·ci만(openapi Command.params 설명) */
export type ReleasePg = PgName | 'SIMULATOR';
export type BotLevel = 'RELAXED' | 'STANDARD' | 'AGGRESSIVE';
export type ReassessMode = 'OFF' | 'SHADOW' | 'ENFORCE';

export type CommandDraft =
  /** 명령 1 */
  | { kind: 'ADMISSION_TARGET'; eventId: string; target: number; fromTarget?: number; reason: string }
  /** 명령 2: 입장 일시정지(operator 1인, 10분 만료) */
  | { kind: 'ADMISSION_PAUSE'; eventId: string; reason: string }
  /** 명령 3 */
  /** moreEventIds는 지켜보는 회차와 함께 멈출 다른 회차(d5 §7.3 명령 3 '회차 하나 이상') */
  | { kind: 'KILL_SWITCH'; scope: CommandScope; eventId?: string; moreEventIds?: readonly string[]; reason: string }
  /** 명령 4: ASN·IP 대역 차단(대역과 ASN 가운데 하나만 있어도 된다. 2인 조건은 서버 판정, 만료 필수) */
  | { kind: 'BLOCK_ASN_IP'; cidrsText: string; asnsText: string; expiresAt: string; reason: string }
  /** 명령 5: 봇 판정 강도(commander 요청 + 2인 승인) */
  | { kind: 'BOT_LEVEL'; level: BotLevel; reassessMode?: ReassessMode; reason: string }
  /** 명령 6 결제 갈래: 대체 결제사 전환 */
  | { kind: 'PG_FALLBACK'; scope: CommandScope; eventId?: string; toPg?: PgName; reason: string }
  /** 명령 6 해제: 결제사 장애로 payment-svc가 스스로 건 새 결제 진입 정지를 연다(commander 1인·재인증, ADR-0366 결정 8) */
  | { kind: 'PG_ENTRY_RELEASE'; pg?: ReleasePg; reason: string }
  /** 명령 6 진입 갈래: 엣지가 도착 시각만 먼저 적는다(만료 24시간 이하 필수) */
  | { kind: 'ENTRY_DEGRADED'; expiresAt: string; reason: string }
  /** 명령 6 상태 조회 갈래: 대기 순번 확인 간격을 두 배로 늘린다 */
  | { kind: 'STATE_DEGRADED'; scope: CommandScope; eventId?: string; reason: string }
  /** 명령 6 CDN 갈래: 대기 상태 파일을 사본으로 고정한다 */
  | { kind: 'STATE_MIRROR_FIXED'; reason: string }
  /** 명령 6 CDN 갈래: 매진 안내를 정적 응답으로 돌린다 */
  | { kind: 'SOLD_OUT_STATIC'; reason: string }
  /** 명령 7: 대기실 공지(승인된 템플릿만). 서버는 회차가 없으면 전체로 읽으므로, 전체는 scope로 직접 고른 때만 보낸다 */
  | { kind: 'LOBBY_BANNER'; scope: CommandScope; eventId: string; templateId: string; nextNoticeAt?: string; reason: string }
  /** 명령 8: 로그 레벨(서비스 일곱, 올리는 두 수준만) */
  | { kind: 'LOG_LEVEL'; service: string; level: 'DEBUG' | 'TRACE'; reason: string }
  /** 명령 9: 비핵심 기능 끄기 */
  | { kind: 'FEATURE_OFF'; flag: string; reason: string }
  /** 명령 11: 자동화 정지(commander 1인, 휴대폰도 허용, params 없음) */
  | { kind: 'AUTOMATION_STOP'; reason: string }
  /** 명령 12: 결제사 지정(온세일 윈도우 밖, 1인 승인) */
  | { kind: 'PG_ASSIGN'; eventId: string; primaryPg: PgName; fallbackPg?: PgName; reason: string };

export type CommandKind = CommandDraft['kind'];

export type CommandType =
  | 'ADMISSION_TARGET'
  | 'KILL_SWITCH'
  | 'DEGRADED_MODE'
  | 'ADMISSION_PAUSE'
  | 'BLOCK_ASN_IP'
  | 'BOT_LEVEL'
  | 'LOG_LEVEL'
  | 'FEATURE_OFF'
  | 'LOBBY_BANNER'
  | 'AUTOMATION_STOP'
  | 'PG_ASSIGN';

/** openapi Command(접수·dry-run 본문) */
export interface CommandBody {
  type: CommandType;
  reason: string;
  params?: Record<string, unknown>;
}

export interface Availability {
  canRequest: boolean;
  reason?: string;
}

/** 화면 이름(카탈로그·작성 판·막힘 글) */
export const COMMAND_NAMES: Record<CommandKind, string> = {
  ADMISSION_TARGET: '동시 예매 인원',
  ADMISSION_PAUSE: '대기열 들여보내기 멈춤',
  KILL_SWITCH: '판매 일시정지',
  BLOCK_ASN_IP: 'ASN·IP 대역 차단',
  BOT_LEVEL: '봇 판정 강도',
  PG_FALLBACK: '대체 결제사 전환',
  PG_ENTRY_RELEASE: '멈춘 결제 바로 열기',
  ENTRY_DEGRADED: '몰릴 때 순번 나눠 주기',
  STATE_DEGRADED: '대기 상태 확인 늦추기',
  STATE_MIRROR_FIXED: '대기 상태를 사본으로 보이기',
  SOLD_OUT_STATIC: '매진 안내만 보이기',
  LOBBY_BANNER: '대기실 공지',
  LOG_LEVEL: '로그 레벨',
  FEATURE_OFF: '비핵심 기능 끄기',
  AUTOMATION_STOP: '자동화 정지',
  PG_ASSIGN: '결제사 지정',
};

export const isCommandKind = (value: string): value is CommandKind => Object.hasOwn(COMMAND_NAMES, value);

/** 무엇에 거는 명령인가: 고른 회차에만, 회차와 전체 가운데 골라서, 늘 모든 공연에 */
export type CommandTargetKind = 'EVENT' | 'EVENT_OR_ALL' | 'ALL';
const TARGETS: Record<CommandKind, CommandTargetKind> = {
  ADMISSION_TARGET: 'EVENT',
  ADMISSION_PAUSE: 'EVENT',
  KILL_SWITCH: 'EVENT_OR_ALL',
  BLOCK_ASN_IP: 'ALL',
  BOT_LEVEL: 'ALL',
  PG_FALLBACK: 'EVENT_OR_ALL',
  PG_ENTRY_RELEASE: 'ALL',
  ENTRY_DEGRADED: 'ALL',
  STATE_DEGRADED: 'EVENT_OR_ALL',
  STATE_MIRROR_FIXED: 'ALL',
  SOLD_OUT_STATIC: 'ALL',
  LOBBY_BANNER: 'EVENT_OR_ALL',
  LOG_LEVEL: 'ALL',
  FEATURE_OFF: 'ALL',
  AUTOMATION_STOP: 'ALL',
  PG_ASSIGN: 'EVENT',
};
export const commandTargetOf = (kind: CommandKind): CommandTargetKind => TARGETS[kind];

const TYPE_OF: Partial<Record<CommandKind, CommandType>> = {
  PG_FALLBACK: 'DEGRADED_MODE',
  PG_ENTRY_RELEASE: 'DEGRADED_MODE',
  ENTRY_DEGRADED: 'DEGRADED_MODE',
  STATE_DEGRADED: 'DEGRADED_MODE',
  STATE_MIRROR_FIXED: 'DEGRADED_MODE',
  SOLD_OUT_STATIC: 'DEGRADED_MODE',
};
export const commandTypeOf = (kind: CommandKind): CommandType => TYPE_OF[kind] ?? (kind as CommandType);

export const PHONE_BLOCKED = '명령 요청과 실행은 태블릿이나 데스크톱에서 합니다';

/** 빈 작성 값. 회차가 있는 명령은 지켜보는 회차로 시작한다 */
export function emptyDraftOf(kind: CommandKind, eventId: string | null): CommandDraft {
  const ev = eventId ?? '';
  const scoped = { scope: 'EVENT', ...(eventId ? { eventId } : {}), reason: '' } as const;
  switch (kind) {
    case 'ADMISSION_TARGET':
      return { kind, eventId: ev, target: Number.NaN, reason: '' };
    case 'BLOCK_ASN_IP':
      return { kind, cidrsText: '', asnsText: '', expiresAt: '', reason: '' };
    case 'BOT_LEVEL':
      return { kind, level: 'STANDARD', reason: '' };
    case 'KILL_SWITCH':
    case 'PG_FALLBACK':
    case 'STATE_DEGRADED':
      return { kind, ...scoped };
    case 'ENTRY_DEGRADED':
      return { kind, expiresAt: '', reason: '' };
    case 'LOBBY_BANNER':
      return { kind, scope: 'EVENT', eventId: ev, templateId: '', reason: '' };
    case 'LOG_LEVEL':
      return { kind, service: '', level: 'DEBUG', reason: '' };
    case 'FEATURE_OFF':
      return { kind, flag: '', reason: '' };
    case 'PG_ASSIGN':
      return { kind, eventId: ev, primaryPg: 'TOSS', reason: '' };
    case 'ADMISSION_PAUSE':
      return { kind, eventId: ev, reason: '' };
    case 'PG_ENTRY_RELEASE':
    case 'STATE_MIRROR_FIXED':
    case 'SOLD_OUT_STATIC':
    case 'AUTOMATION_STOP':
      return { kind, reason: '' };
  }
}

/** 지켜보는 회차를 바꾸거나 풀면(null) 쓰던 사유와 값은 두고 회차만 맞춘다. 푼 회차로 명령이 나가지 않게 한다 */
export function withDraftEvent(draft: CommandDraft, eventId: string | null): CommandDraft {
  if (commandTargetOf(draft.kind) === 'ALL') return draft;
  const next = { ...draft, eventId: eventId ?? '' } as CommandDraft;
  // 함께 멈추려던 회차를 지켜보기 시작하면 두 번 싣지 않는다(서버가 겹친 회차를 받지 않는다)
  return next.kind === 'KILL_SWITCH' && next.moreEventIds ? { ...next, moreEventIds: next.moreEventIds.filter((id) => id !== eventId) } : next;
}

/** 작성 값이 가리키는 회차. 전체 회차이거나 회차가 없는 명령이면 null */
export function draftEventOf(draft: CommandDraft): string | null {
  if ('scope' in draft && draft.scope === 'PLATFORM') return null;
  return ('eventId' in draft && draft.eventId) || null;
}

/** 어디에 걸지 정했는가. 정하기 전에는 나머지 값을 고르지 못하게 한다 */
export const isTargetChosen = (draft: CommandDraft): boolean =>
  commandTargetOf(draft.kind) === 'ALL' || ('scope' in draft && draft.scope === 'PLATFORM') || draftEventOf(draft) !== null;

const isTime = (v: string): boolean => Number.isFinite(Date.parse(v));
/** 승인된 템플릿 ID의 꼴(openapi NoticeTemplate.templateId) */
const TEMPLATE_ID = /^[a-z][a-z0-9-]{2,39}$/;

/** 매개변수 가운데 아직 채우지 않았거나 꼴이 틀린 것. 빈 목록이면 보낼 수 있다(사유는 따로 본다) */
function missingParamsOf(d: CommandDraft): string[] {
  const need = (ok: boolean, what: string): string[] => (ok ? [] : [what]);
  switch (d.kind) {
    case 'ADMISSION_TARGET':
      return [...need(isTargetChosen(d), '대상 회차'), ...need(Number.isInteger(d.target) && d.target > 0, '새 목표 인원')];
    case 'ADMISSION_PAUSE':
      return need(isTargetChosen(d), '대상 회차');
    case 'KILL_SWITCH':
    case 'PG_FALLBACK':
    case 'STATE_DEGRADED':
      return need(isTargetChosen(d), '대상 회차');
    case 'BLOCK_ASN_IP': {
      const asns = asnsOf(d.asnsText);
      return [
        ...need(splitList(d.cidrsText).length > 0 || asns.length > 0, 'IP 대역이나 통신망 번호'),
        ...need(cidrProblems(d.cidrsText).length === 0, '형식에 맞는 IP 대역'),
        ...need(asnProblems(d.asnsText).length === 0, '형식에 맞는 통신망 번호'),
        ...need(isTime(d.expiresAt), '만료 시각'),
      ];
    }
    case 'BOT_LEVEL':
      return [
        ...need(['RELAXED', 'STANDARD', 'AGGRESSIVE'].includes(d.level), '강도'),
        ...need(d.reassessMode === undefined || ['OFF', 'SHADOW', 'ENFORCE'].includes(d.reassessMode), '대기 중 재평가'),
      ];
    case 'PG_ENTRY_RELEASE':
      return need(d.pg !== undefined, '다시 열 결제사');
    case 'ENTRY_DEGRADED':
      return need(isTime(d.expiresAt), '만료 시각');
    case 'LOBBY_BANNER':
      return [...need(isTargetChosen(d), '대상 회차'), ...need(TEMPLATE_ID.test(d.templateId.trim()), '승인된 문구 템플릿'), ...need(!d.nextNoticeAt || Date.parse(d.nextNoticeAt) > Date.now(), '아직 지나지 않은 다음 안내 시각')];
    case 'LOG_LEVEL':
      return [...need(d.service.trim() !== '', '서비스'), ...need(d.level === 'DEBUG' || d.level === 'TRACE', '기록 수준')];
    case 'FEATURE_OFF':
      return need(d.flag.trim() !== '', '끌 기능');
    case 'PG_ASSIGN': {
      const isPg = (v: string): boolean => v === 'TOSS' || v === 'PORTONE';
      return [
        ...need(isTargetChosen(d), '대상 회차'),
        ...need(isPg(d.primaryPg), '기본 결제사'),
        ...need(d.fallbackPg === undefined || (isPg(d.fallbackPg) && d.fallbackPg !== d.primaryPg), '기본과 다른 대체 결제사'),
      ];
    }
    case 'STATE_MIRROR_FIXED':
    case 'SOLD_OUT_STATIC':
    case 'AUTOMATION_STOP':
      return [];
  }
}

export const isReasonFilled = (d: CommandDraft): boolean => d.reason.trim() !== '';
export const areParamsFilled = (d: CommandDraft): boolean => missingParamsOf(d).length === 0;
/** 보내기 전에 채울 칸의 이름(화면이 단추 옆에 보인다) */
export const missingOf = (d: CommandDraft): string[] => [...(isReasonFilled(d) ? [] : ['사유']), ...missingParamsOf(d)];

/** 회차 범위 칸: 회차면 eventIds에 고른 회차를 모두, 전체면 칸 없이 scope만 */
const scopeParams = (d: { scope: CommandScope; eventId?: string; moreEventIds?: readonly string[] }): Record<string, unknown> =>
  d.scope === 'PLATFORM' ? { scope: 'PLATFORM' } : { scope: 'EVENT', eventIds: [d.eventId, ...(d.moreEventIds ?? [])] };

/** 다 채운 작성 값의 매개변수. 명령 11처럼 매개변수가 없으면 undefined */
function paramsOf(d: CommandDraft): Record<string, unknown> | undefined {
  switch (d.kind) {
    case 'ADMISSION_TARGET':
      return { eventId: d.eventId, target: d.target, ...(d.fromTarget !== undefined ? { fromTarget: d.fromTarget } : {}) };
    case 'ADMISSION_PAUSE':
      return { eventId: d.eventId };
    case 'KILL_SWITCH':
      return scopeParams(d);
    case 'BLOCK_ASN_IP': {
      const cidrs = splitList(d.cidrsText);
      const asns = asnsOf(d.asnsText);
      return { ...(cidrs.length > 0 ? { cidrs } : {}), ...(asns.length > 0 ? { asns } : {}), expiresAt: new Date(d.expiresAt).toISOString() };
    }
    case 'BOT_LEVEL':
      return { level: d.level, ...(d.reassessMode ? { reassessMode: d.reassessMode } : {}) };
    case 'PG_FALLBACK':
      return { mode: 'PAYMENT_PG_FALLBACK', ...scopeParams(d), ...(d.toPg ? { toPg: d.toPg } : {}) };
    case 'PG_ENTRY_RELEASE':
      return { mode: 'PAYMENT_ENTRY_RELEASE', pg: d.pg };
    case 'ENTRY_DEGRADED':
      return { mode: 'ENTRY_DEGRADED', expiresAt: new Date(d.expiresAt).toISOString() };
    case 'STATE_DEGRADED':
      return { mode: 'STATE_DEGRADED', ...scopeParams(d) };
    case 'STATE_MIRROR_FIXED':
    case 'SOLD_OUT_STATIC':
      return { mode: d.kind };
    case 'LOBBY_BANNER':
      return { templateId: d.templateId.trim(), ...(d.scope === 'EVENT' ? { eventId: d.eventId } : {}), ...(d.nextNoticeAt ? { nextNoticeAt: d.nextNoticeAt } : {}) };
    case 'LOG_LEVEL':
      return { service: d.service.trim(), level: d.level };
    case 'FEATURE_OFF':
      return { flag: d.flag.trim() };
    case 'PG_ASSIGN':
      return { eventId: d.eventId, primaryPg: d.primaryPg, ...(d.fallbackPg ? { fallbackPg: d.fallbackPg } : {}) };
    case 'AUTOMATION_STOP':
      return undefined;
  }
}

/** 작성 값 → 접수 본문. 칸이 모자라면 null(화면은 보내기를 막는다). 사유는 앞뒤 공백만 지운다 */
export function commandBodyOf(draft: CommandDraft): CommandBody | null {
  if (missingOf(draft).length > 0) return null;
  const params = paramsOf(draft);
  return { type: commandTypeOf(draft.kind), reason: draft.reason.trim(), ...(params ? { params } : {}) };
}

/** 요청(되돌리기·다시 시도도 같다)이 commander만인 유형(ops-svc COMMAND_ROLE_POLICY의 requesterRoles) */
const COMMANDER_REQUEST = new Set(['KILL_SWITCH', 'BOT_LEVEL', 'DEGRADED_MODE', 'AUTOMATION_STOP']);
/** 승인이 commander만인 유형(같은 표의 approverRoles). 명령 5·6은 요청만 commander이고 승인은 operator 이상이다 */
const COMMANDER_APPROVE = new Set(['KILL_SWITCH', 'AUTOMATION_STOP', 'SALE_STOP', 'SALE_RESUME']);

export const isOperatorOrAbove = (role: ConsoleRole): boolean => role === 'operator' || role === 'commander';
export const canRequestType = (role: ConsoleRole, type: string): boolean => (COMMANDER_REQUEST.has(type) ? role === 'commander' : isOperatorOrAbove(role));
export const canApproveType = (role: ConsoleRole, type: string): boolean => (COMMANDER_APPROVE.has(type) ? role === 'commander' : isOperatorOrAbove(role));

/** 받침이 있으면 '은', 없으면 '는' */
const topic = (name: string): string => `${name}${((name.charCodeAt(name.length - 1) - 0xac00) % 28 === 0) ? '는' : '은'}`;
/** 승인 대기 없이 commander 한 사람이 바로 실행하는 명령 */
const IMMEDIATE = new Set<CommandKind>(['KILL_SWITCH', 'AUTOMATION_STOP', 'PG_ENTRY_RELEASE']);

/** 명령 요청 화면 막힘. 휴대폰은 안전 쪽 조치인 명령 11만 낼 수 있다(control-tower §12) */
export function commandAvailability(o: { role: ConsoleRole; layout: ConsoleLayoutKind; kind: CommandKind }): Availability {
  if (o.layout === 'phone' && o.kind !== 'AUTOMATION_STOP') return { canRequest: false, reason: PHONE_BLOCKED };
  if (canRequestType(o.role, commandTypeOf(o.kind))) return { canRequest: true };
  const who = COMMANDER_REQUEST.has(commandTypeOf(o.kind)) ? '총괄 책임자만' : '운영자 이상만';
  return { canRequest: false, reason: `${topic(COMMAND_NAMES[o.kind])} ${who} ${IMMEDIATE.has(o.kind) ? '실행' : '요청'}할 수 있습니다` };
}

/**
 * 제출 하나(사용자 동작 하나)의 멱등 키(따옴표 없는 UUID v4, openapi IdempotencyKey). 같은 제출을 다시 보내면 같은 키,
 * 값을 바꿔 새로 보내면 화면이 새 Submission을 만든다(docs/frontend.md §4.1 '멱등 키', 계획 6-3).
 */
export class Submission {
  readonly idempotencyKey: string = crypto.randomUUID();
}
