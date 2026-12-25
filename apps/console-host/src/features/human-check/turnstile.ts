// Cloudflare Turnstile 스크립트 싣기(docs/frontend.md §5.14.2). 버전 없는 주소라 SRI를 걸 수 없어 CSP로 출처를 묶는다(로그인 문서에만 연다).

/** 스크립트가 window.turnstile에 두는 것 가운데 쓰는 만큼 */
export interface WidgetApi {
  render(el: HTMLElement, options: Record<string, unknown>): string | undefined;
  remove(id: string): void;
}

const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

interface TrustedTypesLike {
  createPolicy(name: string, rules: { createScriptURL(url: string): string }): { createScriptURL(url: string): unknown };
}

let policy: ReturnType<TrustedTypesLike['createPolicy']> | undefined;

/** Trusted Types가 있으면 이 주소 하나만 통과시키는 정책을 거친다(정책 이름은 §5.14.1 허용 목록의 peaket) */
function scriptUrl(): unknown {
  if (!('trustedTypes' in globalThis)) return SCRIPT;
  const tt = (globalThis as unknown as { trustedTypes?: TrustedTypesLike }).trustedTypes;
  if (!tt) return SCRIPT;
  policy ??= tt.createPolicy('peaket', {
    createScriptURL(url) {
      if (url !== SCRIPT) throw new TypeError(`허락하지 않은 스크립트 주소: ${url}`);
      return url;
    },
  });
  return policy.createScriptURL(SCRIPT);
}

let loading: Promise<WidgetApi | null> | null = null;

/** 한 문서에 한 번만 싣는다. 싣지 못했거나 창을 쓸 수 없으면 null이고, 다음에 부르면 새로 싣는다 */
export function loadTurnstile(): Promise<WidgetApi | null> {
  const w = window as unknown as { turnstile?: WidgetApi };
  if (w.turnstile) return Promise.resolve(w.turnstile);
  loading ??= new Promise((resolve) => {
    const script = document.createElement('script');
    const finish = (api: WidgetApi | null) => {
      // 실은 뒤의 창은 window.turnstile이 갖고 있다
      loading = null;
      if (!api) script.remove();
      resolve(api);
    };
    (script as unknown as { src: unknown }).src = scriptUrl();
    script.async = true;
    script.onload = () => finish(w.turnstile ?? null);
    script.onerror = () => finish(null);
    document.head.append(script);
  });
  return loading;
}
