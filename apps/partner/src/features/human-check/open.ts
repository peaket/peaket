// 관리 계정 로그인의 사람 확인(auth-controls §2.3, ADR-0519 결정 4). 자리 하나에 창을 띄우고 토큰이나 까닭을 알린다.
// - 토큰의 action은 login이다. identity-svc가 검증할 때 맞춰 본다(turnstile-human-check.ts).
// - 토큰은 300초 1회용이다. 마친 창도 시간이 지나는지 알아야 하므로 그 토큰을 쓰거나 화면을 떠날 때까지 둔다.
// - 토큰은 이 모듈에 두지 않고 부른 쪽에 바로 넘긴다.
// - 개발 서버(next dev)는 흉내를 쓴다. 실제 창을 보려면 NEXT_PUBLIC_PEAKET_HUMAN_CHECK=turnstile로 띄운다. 팬 웹(apps/web/src/features/human-check)과 같은 규칙이다.
import { loadTurnstile, type WidgetApi } from './turnstile';

/** unavailable 창을 싣지 못했거나 사이트 키가 없다 · failed 확인에 실패했다 · expired 시간이 지났다 */
export type HumanCheckProblem = 'unavailable' | 'failed' | 'expired';

export interface HumanCheckHandlers {
  onToken: (token: string) => void;
  /** 이 창은 끝났다. 다시 하려면 새로 연다 */
  onProblem: (problem: HumanCheckProblem) => void;
}

const SITE_KEY = process.env.NEXT_PUBLIC_PEAKET_TURNSTILE_SITEKEY ?? '';
/** 창이 답 없이 멈추면 콜백이 오지 않는다: 2분 [가정]이면 시간이 지난 것으로 본다 */
const NO_ANSWER_MS = 120_000;

async function loadWidget(): Promise<WidgetApi | null> {
  if (process.env.NODE_ENV === 'development' && process.env.NEXT_PUBLIC_PEAKET_HUMAN_CHECK !== 'turnstile') {
    const { devSimulator } = await import('./dev-simulator');
    return devSimulator();
  }
  return SITE_KEY ? loadTurnstile() : null;
}

/** slot에 창 하나를 띄운다. signal을 끊으면 창을 거두고 더 알리지 않는다 */
export async function openHumanCheck(slot: HTMLElement, { onToken, onProblem }: HumanCheckHandlers, signal: AbortSignal): Promise<void> {
  // StrictMode의 첫 번째 효과처럼 이미 떠난 자리에는 스크립트도 싣지 않는다
  if (signal.aborted) return;
  const api = await loadWidget();
  if (signal.aborted) return;
  if (!api) {
    onProblem('unavailable');
    return;
  }

  let id: string | undefined;
  let isClosed = false;
  const close = () => {
    if (isClosed) return;
    isClosed = true;
    clearTimeout(noAnswer);
    if (id === undefined) return;
    try {
      api.remove(id);
    } catch {
      // 이미 사라진 창
    }
  };
  const endWith = (problem: HumanCheckProblem) => {
    if (isClosed) return;
    close();
    onProblem(problem);
  };
  const noAnswer = setTimeout(() => endWith('expired'), NO_ANSWER_MS);
  signal.addEventListener('abort', close, { once: true });

  try {
    id = api.render(slot, {
      sitekey: SITE_KEY,
      action: 'login',
      language: 'ko',
      size: 'flexible',
      // 다시 할지는 사람이 정한다. 창이 스스로 되풀이하면 화면의 까닭과 어긋난다
      retry: 'never',
      'refresh-expired': 'manual',
      'refresh-timeout': 'manual',
      callback: (token: unknown) => {
        if (isClosed) return;
        if (typeof token !== 'string' || token === '') {
          endWith('failed');
          return;
        }
        clearTimeout(noAnswer);
        onToken(token);
      },
      'error-callback': () => {
        endWith('failed');
        // 오류를 다뤘다고 알려 위젯이 콘솔에 적지 않게 한다
        return true;
      },
      'expired-callback': () => endWith('expired'),
      'timeout-callback': () => endWith('expired'),
    });
  } catch {
    endWith('unavailable');
  }
}
