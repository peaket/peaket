// 공유하기의 순수 규칙과 브라우저 호출(소유자 결정 2026-12-14, ADR-0461).

/** 공유할 주소: 지금 화면의 쿼리와 해시는 뺀다(모달·재시도 값이 섞이지 않게) */
export const shareUrlOf = (href: string): string => href.replace(/[?#].*$/, '');

/** 문자 앱이 있는 기기인가(휴대폰). 태블릿·컴퓨터는 문자 공유를 보이지 않는다 */
export const canSendSms = (userAgent: string): boolean => /iPhone|Android.+Mobile/i.test(userAgent);

/** 받는 사람을 비운 문자 앱 주소. '?&body='는 iOS와 안드로이드가 함께 알아듣는 꼴이다 */
export const smsHref = (title: string, url: string): string => `sms:?&body=${encodeURIComponent(`${title}\n${url}`)}`;

export type ShareResult = 'shared' | 'copied' | 'cancelled' | 'failed';

export interface ShareEnv {
  /** navigator.share와 navigator.canShare. 없는 브라우저는 undefined */
  share?: (data: ShareData) => Promise<void>;
  canShare?: (data: ShareData) => boolean;
  copy: (text: string) => Promise<boolean>;
}

/** 기기 공유 창을 쓸 수 있으면 열고, 없거나 열지 못하면 주소를 복사한다. 사람이 공유 창을 닫은 것은 실패가 아니다 */
export async function shareLink(env: ShareEnv, data: { title: string; url: string }): Promise<ShareResult> {
  if (env.share && (env.canShare?.(data) ?? true)) {
    try {
      await env.share(data);
      return 'shared';
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') return 'cancelled';
    }
  }
  return (await env.copy(data.url)) ? 'copied' : 'failed';
}

/** 글 복사. 클립보드 권한이 없거나 https가 아닌 화면은 숨긴 글상자를 골라 복사한다 */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = Object.assign(document.createElement('textarea'), { value: text, readOnly: true });
    area.style.cssText = 'position:fixed;top:0;opacity:0';
    document.body.append(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  }
}
