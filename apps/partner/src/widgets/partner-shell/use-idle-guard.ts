'use client';
// 라이브 셸의 유휴 경고·만료(POL-019, d5 §6.1 '유휴 만료 경고', ADR-0505 결정 4). 시계 규칙은 shared/lib/session-clock.ts다.
// - 서버 세션을 늘린 지 58분이면 경고 대화상자, 60분이면 지금 주소를 next로 로그인 화면에 보낸다.
// - 사람 입력이 있었고 갱신한 지 5분이 지났으면 미리 갱신한다. [계속 사용]은 바로 갱신한다.
// API 클라이언트는 갱신할 때만 늦게 가져온다(첫 화면 JS 예산, §5.8).
import { useEffect, useRef, useState } from 'react';
import { loginHrefFor } from '@/shared/api/session-guard';
import {
  idlePhaseOf,
  keepAliveDue,
  lastHumanInputAt,
  onHumanInput,
  sessionTouchedAt,
  startActivityTracking,
} from '@/shared/lib/session-clock';

/** 남은 시간을 다시 보는 간격. 숨긴 탭은 브라우저가 늦추므로 다시 보일 때도 본다 */
const CHECK_MS = 10_000;

export function useIdleGuard(enabled: boolean): { warning: boolean; onContinue: () => void } {
  const [warning, setWarning] = useState(false);
  const keepAliveRef = useRef<() => void>(() => {});

  useEffect(() => {
    if (!enabled) return;
    startActivityTracking();
    let sentToLogin = false;
    let inflight = false;

    const check = () => {
      const phase = idlePhaseOf(Date.now(), sessionTouchedAt());
      if (phase === 'expired') {
        if (!sentToLogin) {
          sentToLogin = true;
          window.location.replace(loginHrefFor(window.location.pathname, window.location.search));
        }
        return;
      }
      setWarning(phase === 'warning');
    };

    const keepAlive = () => {
      if (inflight) return;
      inflight = true;
      void import('@/shared/api')
        .then((m) => m.keepSessionAlive())
        .catch(() => undefined)
        .finally(() => {
          inflight = false;
          check();
        });
    };
    keepAliveRef.current = keepAlive;

    const offInput = onHumanInput(() => {
      if (keepAliveDue(Date.now(), sessionTouchedAt(), lastHumanInputAt())) keepAlive();
    });
    const timer = setInterval(check, CHECK_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') check();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('storage', check);
    check();
    return () => {
      offInput();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('storage', check);
      keepAliveRef.current = () => {};
    };
  }, [enabled]);

  return {
    warning: enabled && warning,
    onContinue: () => {
      setWarning(false);
      keepAliveRef.current();
    },
  };
}
