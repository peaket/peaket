// Cloudflare Turnstile 스크립트 싣기(docs/frontend.md §5.14.2, ADR-0211 결정 3). 버전 없는 주소라 SRI를 걸 수 없다.

/** 스크립트가 window.turnstile에 두는 것 가운데 쓰는 만큼 */
export interface WidgetApi {
  render(el: HTMLElement, options: Record<string, unknown>): string | undefined;
  remove(id: string): void;
}

const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

let loading: Promise<WidgetApi | null> | null = null;

/** 한 문서에 한 번만 싣는다. 싣지 못했거나(차단 확장 등) 창을 쓸 수 없으면 null이고, 다음에 부르면 새로 싣는다 */
export function loadTurnstile(): Promise<WidgetApi | null> {
  const w = window as unknown as { turnstile?: WidgetApi };
  if (w.turnstile) return Promise.resolve(w.turnstile);
  loading ??= new Promise((resolve) => {
    const script = document.createElement('script');
    const finish = (api: WidgetApi | null) => {
      if (!api) {
        loading = null;
        script.remove();
      }
      resolve(api);
    };
    script.src = SCRIPT;
    script.async = true;
    // 프레임워크 스크립트에 붙은 이 응답의 nonce(브라우저는 속성 값을 숨기고 nonce 특성으로만 준다)
    const nonce = document.querySelector<HTMLScriptElement>('script[nonce]')?.nonce;
    if (nonce) script.nonce = nonce;
    script.onload = () => finish(w.turnstile ?? null);
    script.onerror = () => finish(null);
    document.head.append(script);
  });
  return loading;
}
