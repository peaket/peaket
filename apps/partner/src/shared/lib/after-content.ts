// 급하지 않은 셸의 값(회사 이름·읽지 않은 알림 수)은 본문이 그려진 뒤에 부른다. 본문의 첫 목록과 함께 나가면 본문보다 먼저 줄을 서서
// 판매 현황의 가장 큰 내용이 보이는 때(LCP)가 0.5초 넘게 늦었다(2026-12-25, 0b465a915부터, docs/frontend.md §5.8).
// 역할처럼 화면을 막고 여는 값에는 쓰지 않는다.
import { useEffect, useState } from 'react';

/** 화면이 계속 바쁘거나 탭이 숨어 그리지 않아도 이보다 오래 미루지 않는다(ms) [가정] */
const LATEST_MS = 1_000;
/** 그림이 나간 뒤 두는 틈(ms) [가정]. 틈이 없으면 다섯 번에 두 번은 본문을 그리는 프레임과 겹쳤다(2026-12-25) */
const SETTLE_MS = 300;

let ready: Promise<void> | undefined;

/**
 * 브라우저가 한가해진 뒤 그림이 한 번 나가면 풀린다. 처음 한가한 때만 기다리면 본문을 그리기 직전일 수 있다.
 * 한 번 풀리면 그다음부터는 기다리지 않는다. 한가한 때를 알리지 않는 브라우저(Safari)는 바로 부른다
 */
export function afterContent(): Promise<void> {
  if (ready) return ready;
  if (typeof requestIdleCallback === 'function') {
    ready = new Promise((done) => {
      const late = setTimeout(done, LATEST_MS);
      const finish = () => {
        clearTimeout(late);
        done();
      };
      // 첫 프레임이 지금까지의 본문을 그리고, 둘째 프레임이 오면 그것이 화면에 나갔다
      requestIdleCallback(() => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(finish, SETTLE_MS))));
    });
    return ready;
  }
  return Promise.resolve();
}

/** 급하지 않은 조회의 `enabled`에 쓴다. 본문이 그려질 때까지 false다 */
export function useContentShown(): boolean {
  const [isShown, setIsShown] = useState(false);
  useEffect(() => {
    let isStopped = false;
    void afterContent().then(() => {
      if (!isStopped) setIsShown(true);
    });
    return () => {
      isStopped = true;
    };
  }, []);
  return isShown;
}
