// 명령의 매개변수(openapi Command.params) → 사람이 읽는 줄. 승인자가 무엇을 승인하는지 빠짐없이 보게 한다(d5 §3.9 '파라미터를 줄이지 않고').
import { kstDateTime } from '@/shared/lib/kst';

export interface ParamRow {
  label: string;
  value?: string;
  /** 회차 이름으로 그릴 회차들 */
  eventIds?: readonly string[];
}

export const PG_LABELS: Record<string, string> = { TOSS: '토스페이먼츠', PORTONE: '포트원', SIMULATOR: '결제사 흉내 서버' };
export const BOT_LEVEL_LABELS: Record<string, string> = { RELAXED: '완화', STANDARD: '기본', AGGRESSIVE: '강화' };
export const REASSESS_LABELS: Record<string, string> = { OFF: '끔', SHADOW: '그림자(기록만 하고 막지 않음)', ENFORCE: '적용(의심되면 격리)' };
/** 명령 8이 받는 서비스(openapi Command.params LOG_LEVEL). 다른 값은 서버가 422로 거른다 */
export const LOG_SERVICE_LABELS: Record<string, string> = {
  'core-svc': '공연·알림',
  'identity-svc': '계정·로그인',
  'ops-svc': '관제',
  'payment-svc': '결제',
  'purchase-svc': '좌석·주문',
  'queue-svc': '대기열',
  'ticket-svc': '티켓·입장',
};
/** 명령 9가 끌 수 있는 기능(openapi Command.params FEATURE_OFF) */
export const FEATURE_LABELS: Record<string, string> = { reviews: '관람 후기', 'kopis-report': '공연예술통합전산망 일일 전송', 'refund-batches': '일괄 환불의 새 묶음', 'webhook-retry': '파트너 웹훅 다시 보내기', 'bulk-notifications': '오픈·취소표 알림 대량 발송' };
const SCALE_LABELS: Record<string, string> = { SMALL: '소형', MEDIUM: '중형', LARGE: '대형' };
const SUSPENSION_LABELS: Record<string, string> = { SELLER_IDENTITY: '판매자 신원', LEGAL_REQUEST: '법적 요청', FRAUD_SUSPECTED: '사기 의심', OTHER: '기타' };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const textOf = (v: unknown): string => (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? String(v) : JSON.stringify(v));
/** 아는 값은 이름으로, 모르는 값은 받은 그대로 보인다(승인자에게 '확인 필요'로 가리지 않는다) */
const named = (labels: Record<string, string>) => (v: unknown) => labels[String(v)] ?? textOf(v);
const listText = (v: unknown, prefix = ''): string => (Array.isArray(v) ? v.map((x) => `${prefix}${textOf(x)}`).join(', ') : textOf(v));

/** 칸 이름 → 보이는 이름과 값. 회차·범위·모드는 아래에서 따로 다룬다 */
const FIELDS: Record<string, { label: string; text: (v: unknown) => string }> = {
  target: { label: '새 목표', text: (v) => (typeof v === 'number' ? `${v.toLocaleString('ko-KR')}명` : textOf(v)) },
  fromTarget: { label: '바꾸기 전 목표', text: (v) => (typeof v === 'number' ? `${v.toLocaleString('ko-KR')}명` : textOf(v)) },
  cidrs: { label: '차단할 IP 대역', text: (v) => listText(v) || '없음' },
  asns: { label: '차단할 통신망 번호(ASN)', text: (v) => listText(v, 'AS') || '없음' },
  expiresAt: { label: '만료', text: (v) => (typeof v === 'string' ? kstDateTime(v) : textOf(v)) },
  level: { label: '강도', text: named(BOT_LEVEL_LABELS) },
  reassessMode: { label: '대기 중 재평가', text: named(REASSESS_LABELS) },
  service: { label: '서비스', text: named(LOG_SERVICE_LABELS) },
  flag: { label: '끌 기능', text: named(FEATURE_LABELS) },
  templateId: { label: '문구 템플릿', text: textOf },
  banner: { label: '공지 문구', text: (v) => (isObject(v) && typeof v.ko === 'string' ? v.ko : textOf(v)) },
  nextNoticeAt: { label: '다음 안내 시각', text: (v) => (typeof v === 'string' ? kstDateTime(v) : textOf(v)) },
  nextNotice: { label: '시각 뒤에 붙는 문장', text: (v) => (isObject(v) && isObject(v.texts) && typeof v.texts.ko === 'string' ? v.texts.ko : textOf(v)) },
  toPg: { label: '보낼 결제사', text: named(PG_LABELS) },
  pg: { label: '다시 열 결제사', text: named(PG_LABELS) },
  primaryPg: { label: '기본 결제사', text: named(PG_LABELS) },
  fallbackPg: { label: '대체 결제사', text: named(PG_LABELS) },
  scale: { label: '새 규모', text: named(SCALE_LABELS) },
  reasonCode: { label: '사유 종류', text: named(SUSPENSION_LABELS) },
};
/** suspensionRef는 같은 판매 중지로 묶인 명령들의 내부 번호라 보일 것이 없다 */
const HANDLED = new Set(['mode', 'scope', 'eventId', 'eventIds', 'suspensionRef', ...Object.keys(FIELDS)]);

function eventRow(params: Record<string, unknown>, eventId: string | null | undefined): ParamRow[] {
  if (params.scope === 'PLATFORM') return [{ label: '대상', value: '전체 회차' }];
  const ids = Array.isArray(params.eventIds) ? params.eventIds.filter((x): x is string => typeof x === 'string') : [];
  const one = typeof params.eventId === 'string' && params.eventId !== '' ? params.eventId : eventId;
  if (ids.length > 0) return [{ label: '대상 회차', eventIds: ids }];
  return one ? [{ label: '대상 회차', eventIds: [one] }] : [];
}

/** 회차가 없는 명령의 대상 */
const PLATFORM_TYPES = new Set(['BLOCK_ASN_IP', 'BOT_LEVEL', 'LOBBY_BANNER', 'LOG_LEVEL', 'FEATURE_OFF', 'AUTOMATION_STOP', 'DEGRADED_MODE']);

export function paramRowsOf({ type, params, eventId }: { type?: string | undefined; params?: unknown; eventId?: string | null | undefined }): ParamRow[] {
  const p = isObject(params) ? params : {};
  const target = eventRow(p, eventId);
  const rows: ParamRow[] = target.length > 0 ? target : PLATFORM_TYPES.has(type ?? '') ? [{ label: '대상', value: '전체 회차' }] : [];
  for (const [key, field] of Object.entries(FIELDS)) {
    // 로그 레벨의 level은 강도가 아니라 수준이다
    if (p[key] !== undefined && p[key] !== null) rows.push({ label: key === 'level' && type === 'LOG_LEVEL' ? '기록 수준' : field.label, value: field.text(p[key]) });
  }
  // 새로 생긴 칸을 숨기면 승인자가 모르고 승인한다. 이름을 모르는 칸도 받은 그대로 적는다
  const others = Object.entries(p).filter(([key, v]) => !HANDLED.has(key) && v !== undefined && v !== null);
  if (others.length > 0) rows.push({ label: '그 밖의 값', value: others.map(([key, v]) => `${key} ${textOf(v)}`).join(' · ') });
  return rows;
}
