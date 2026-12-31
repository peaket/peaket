// 제어 gRPC로 받는 대기 화면 제어 상태(F-02-1 OPS-300, ADR-0365 결정 2·6, ADR-0214 결정 4, docs/data.md §3 q:{event:E}:notice).
// 명령 3 판매 일시정지(SALE_PAUSE, {"paused": bool})와 명령 7 대기실 공지(LOBBY_BANNER, {"banner": 글 또는 null}),
// 명령 6 상태 조회 Degraded(STATE_DEGRADED, {"stateDegraded": bool})를 notice 키에 종류마다의 판·명령 칸과 함께 둔다.
// 범위가 전체면 회차 자리에 PLATFORM을 쓴 키(q:{event:PLATFORM}:notice)다. 대기 상태 파일이 두 키를 함께 읽는다(HOT-010).
// 이 파일은 프레임워크를 모른다. 바라는 상태 꼴 검사와 칸 이름만 둔다.

/** 받는 제어 종류(proto ControlKind 이름) */
export const QUEUE_NOTICE_KINDS = ['CONTROL_KIND_SALE_PAUSE', 'CONTROL_KIND_LOBBY_BANNER', 'CONTROL_KIND_STATE_DEGRADED'] as const;
export type QueueNoticeKind = (typeof QUEUE_NOTICE_KINDS)[number];

/** 전체 범위 이름 */
export const QUEUE_NOTICE_PLATFORM = 'PLATFORM';

/** 공지 배너 글 상한 500자 [가정](ADR-0365 결정 2) */
export const LOBBY_BANNER_MAX = 500;

/** 종류마다 값·판·명령 칸(ADR-0365 결정 6). version·commandId는 종류와 상관없이 마지막으로 적용한 제어다(HOT-010) */
export const QUEUE_NOTICE_FIELDS: Readonly<Record<QueueNoticeKind, { readonly value: string; readonly rev: string; readonly cmd: string }>> = Object.freeze({
  CONTROL_KIND_SALE_PAUSE: { value: 'paused', rev: 'pausedRev', cmd: 'pausedCmd' },
  CONTROL_KIND_LOBBY_BANNER: { value: 'banner', rev: 'bannerRev', cmd: 'bannerCmd' },
  CONTROL_KIND_STATE_DEGRADED: { value: 'stateDegraded', rev: 'stateDegradedRev', cmd: 'stateDegradedCmd' },
});

/** 배너와 함께 바뀌는 다음 안내 시각의 칸(JSON, ADR-0709). 배너의 판을 함께 쓴다 */
export const NEXT_NOTICE_FIELD = 'bannerNext';

/** 다음 안내 시각과 네 언어 문장. 문장은 ops-svc가 틀에 채워 보낸다 */
export interface NextNotice {
  readonly atMs: number;
  readonly texts: { readonly ko: string; readonly en: string; readonly ja: string; readonly zh: string };
}

/** notice 한 칸 쓰기. value가 null이면 값 칸을 지운다(배너 내리기) */
export interface QueueNoticeWrite {
  /** 회차 ID 또는 PLATFORM */
  readonly scope: string;
  readonly kind: QueueNoticeKind;
  /** 저장할 글('1'·'0' 또는 배너 글). null은 칸 지움 */
  readonly value: string | null;
  /** 배너만: 함께 둘 다음 안내 시각(JSON). null이면 지운다 */
  readonly nextNotice?: string | null;
  readonly revision: number;
  readonly commandId: string;
}

type NoticeValue = Pick<QueueNoticeWrite, 'value' | 'nextNotice'>;

export const QUEUE_NOTICES = Symbol('queue.QueueNotices');
/** notice 비교하고 쓰기. 판이 그 종류의 판 칸보다 클 때만 쓰고, 쓴 뒤(또는 지금)의 판을 돌려준다. 실패하면 던진다 */
export interface QueueNotices {
  write(w: QueueNoticeWrite): Promise<number>;
}

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
const BIDI = /[‪-‮⁦-⁩]/;

/** 바라는 상태 JSON을 객체로. 배열·다른 꼴은 undefined */
function objectOf(json: string): Record<string, unknown> | undefined {
  let v: unknown;
  try {
    v = JSON.parse(json);
  } catch {
    return undefined;
  }
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
}

/** 한 줄로 그릴 수 있는 글인가: 1~500자, NFC, 제어·양방향 제어 문자 없음 */
function isLineText(v: unknown): v is string {
  if (typeof v !== 'string') return false;
  const length = [...v].length;
  return length > 0 && length <= LOBBY_BANNER_MAX && v.normalize('NFC') === v && !CONTROL.test(v) && !BIDI.test(v);
}

/** 저장한 JSON이나 받은 값에서 다음 안내 시각을 읽는다. 모양이 틀리면 undefined */
export function nextNoticeOf(v: unknown): NextNotice | undefined {
  if (typeof v !== 'object' || v === null) return undefined;
  const { atMs, texts } = v as { atMs?: unknown; texts?: unknown };
  if (typeof atMs !== 'number' || !Number.isSafeInteger(atMs) || atMs <= 0 || typeof texts !== 'object' || texts === null) return undefined;
  const { ko, en, ja, zh } = texts as Record<string, unknown>;
  return isLineText(ko) && isLineText(en) && isLineText(ja) && isLineText(zh) ? { atMs, texts: { ko, en, ja, zh } } : undefined;
}

/** 칸이 key 하나뿐인가 */
function hasOnly(v: Record<string, unknown>, key: string): boolean {
  const keys = Object.keys(v);
  return keys.length === 1 && keys[0] === key;
}

/** {key: bool} → '1'·'0' */
function flagValueOf(v: Record<string, unknown>, key: string): { readonly value: string } | undefined {
  const on = v[key];
  if (!hasOnly(v, key) || typeof on !== 'boolean') return undefined;
  return { value: on ? '1' : '0' };
}

/** {"banner": 글 | null, "nextNotice"?: 다음 안내} → 저장할 두 값. 배너를 내리면 다음 안내도 지운다 */
function bannerValueOf(v: Record<string, unknown>): NoticeValue | undefined {
  const { banner, nextNotice, ...others } = v;
  if (Object.keys(others).length > 0) return undefined;
  if (banner === null) return nextNotice === undefined ? { value: null, nextNotice: null } : undefined;
  if (!isLineText(banner)) return undefined;
  if (nextNotice === undefined) return { value: banner, nextNotice: null };
  const next = nextNoticeOf(nextNotice);
  return next && { value: banner, nextNotice: JSON.stringify(next) };
}

/**
 * 종류마다의 바라는 상태를 저장할 값으로 바꾼다(ADR-0365 결정 2). 모르는 칸·틀린 꼴이면 undefined(받는 층이 INVALID_ARGUMENT, 쓰기 0).
 * - SALE_PAUSE: {"paused": bool} → '1'·'0'
 * - LOBBY_BANNER: {"banner": 글 | null, "nextNotice"?} → 글(1~500자, NFC, 제어·양방향 제어 문자 없음) 또는 null과, 다음 안내 시각(ADR-0709)
 * - STATE_DEGRADED: {"stateDegraded": bool} → '1'·'0'
 */
export function noticeValueOf(kind: QueueNoticeKind, json: string): NoticeValue | undefined {
  const v = objectOf(json);
  if (!v) return undefined;
  switch (kind) {
    case 'CONTROL_KIND_SALE_PAUSE':
      return flagValueOf(v, 'paused');
    case 'CONTROL_KIND_STATE_DEGRADED':
      return flagValueOf(v, 'stateDegraded');
    default:
      return bannerValueOf(v);
  }
}
