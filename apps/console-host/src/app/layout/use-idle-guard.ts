// 셸의 유휴 경고·만료(POL-019, d5 §7.1 '유휴 만료 경고', FE-T23). 시계 규칙은 shared/lib/session-clock.ts이고 파트너 셸(ADR-0505 결정 4)과 같다.
// - 서버 세션을 늘린 지 58분이면 경고하고, 60분이면 로그인 화면으로 보낸다(onEnded).
// - 사람 입력이 있었고 갱신한 지 5분이 지났으면 미리 갱신한다. [계속 사용]은 바로 갱신한다.
import { useEffect, useEffectEvent, useState } from 'react';
import { keepSessionAlive } from '@/shared/api/session-query';
import { idlePhaseOf, keepAliveDue, lastHumanInputAt, runSessionClock, sessionTouchedAt } from '@/shared/lib/session-clock';

/** 남은 시간을 다시 보는 간격. 숨긴 탭은 브라우저가 늦추므로 다시 보일 때도 본다 */
const CHECK_MS = 10_000;

export interface IdleGuard {
  isWarning: boolean;
  /** 서버 세션을 지금 늘린다 */
  keepAlive: () => void;
}

export function useIdleGuard({ isOn, onEnded }: { isOn: boolean; onEnded: () => void }): IdleGuard {
  const [isWarning, setWarning] = useState(false);

  const check = () => {
    const phase = idlePhaseOf(Date.now(), sessionTouchedAt());
    setWarning(phase === 'warning');
    if (phase === 'expired') onEnded();
  };

  const keepAlive = async () => {
    if ((await keepSessionAlive()) === 'unauthorized') onEnded();
    else check();
  };

  const onCheck = useEffectEvent(check);
  const onInput = useEffectEvent(() => {
    // 경고가 떠 있으면 [계속 사용]이 갱신한다. 창 밖을 잘못 누른 것까지 '계속 쓴다'로 보지 않는다
    if (!isWarning && keepAliveDue(Date.now(), sessionTouchedAt(), lastHumanInputAt())) void keepAlive();
  });

  useEffect(() => {
    if (!isOn) return undefined;
    const stopClock = runSessionClock(onInput);
    const timer = setInterval(onCheck, CHECK_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') onCheck();
    };
    document.addEventListener('visibilitychange', onVisible);
    onCheck();
    return () => {
      stopClock();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [isOn]);

  return { isWarning: isOn && isWarning, keepAlive: () => void keepAlive() };
}
