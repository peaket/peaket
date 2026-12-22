// 개발 서버 전용 사람 확인 흉내. 외부 스크립트 없이 0.8초 뒤 토큰을 준다. 로컬 흉내 검증 서버(tools/local/mock-siteverify.mjs)가 이 토큰을 받는다.
// 주소에 ?hc=fail이 있으면 실패한다. 운영 빌드에는 들어가지 않는다(open.ts가 NODE_ENV가 development일 때만 가져온다).
import type { WidgetApi } from './turnstile';

const SOLVE_MS = 800;

export function devSimulator(): WidgetApi {
  const timers = new Map<string, number>();
  return {
    render(el, options) {
      const id = crypto.randomUUID();
      const note = document.createElement('p');
      note.className = 't-xs muted';
      note.textContent = '개발용 사람 확인 흉내: 확인하고 있습니다';
      el.replaceChildren(note);
      timers.set(
        id,
        window.setTimeout(() => {
          if (new URLSearchParams(window.location.search).get('hc') === 'fail') {
            (options['error-callback'] as () => void)();
            return;
          }
          note.textContent = '개발용 사람 확인 흉내: 마쳤습니다';
          (options.callback as (token: string) => void)(`sim.${String(options.action)}.${crypto.randomUUID()}`);
        }, SOLVE_MS),
      );
      return id;
    },
    remove(id) {
      window.clearTimeout(timers.get(id));
      timers.delete(id);
    },
  };
}
