// 알림 문안을 만들 때 함께 쓰는 글 규칙: 한국 시각, 금액, 화면 링크. 종류별 문안은 fan-notify.ts·order-notices.ts에 있다.

export type Vars = Record<string, string | number | boolean | null>;

export interface NoticeMessage {
  title: string;
  body: string;
  url?: string;
}

/** 문안 변수 하나를 글자일 때만 읽는다 */
export type TextVar = (key: string) => string | undefined;

const two = (n: number): string => String(n).padStart(2, '0');
const kstOf = (iso: string | undefined): Date | undefined => {
  const ms = iso ? Date.parse(iso) : Number.NaN;
  return Number.isFinite(ms) ? new Date(ms + 9 * 3_600_000) : undefined;
};

/** 알림톡 템플릿에 넣는 KST 표기(YYYY-MM-DD HH:mm). 시각을 읽지 못하면 빈 글자다 */
export function kstText(iso: string | undefined): string {
  const d = kstOf(iso);
  return d ? `${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}` : '';
}

/** 시각(ISO 8601)을 KST 'YYYY-MM-DD HH:mm'으로. 읽지 못하면 '방금' */
export const kstMinuteText = (iso: string | undefined): string => kstText(iso) || '방금';

/** 한국 날짜(2026년 12월 27일). 읽지 못하면 '최근'이다(알림 작업이 던져 보내지 못하는 것보다 낫다) */
export function kstDateText(iso: string | undefined): string {
  const d = kstOf(iso);
  return d ? `${d.getUTCFullYear()}년 ${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일` : '최근';
}

export const wonText = (amount: number): string => `₩${amount.toLocaleString('ko-KR')}`;

/** 화면 링크는 같은 출처 상대 경로만 받는다(서비스 워커 허용 경로) */
export const safeUrl = (raw: string | undefined): string | undefined => (raw && raw.startsWith('/') && !raw.startsWith('//') && !raw.includes('\\') ? raw : undefined);

/** 받을 수 있는 링크일 때만 url 칸을 싣는다 */
export function withLink(title: string, body: string, rawUrl: string | undefined): NoticeMessage {
  const url = safeUrl(rawUrl);
  return { title, body, ...(url ? { url } : {}) };
}
