// SCR-030 위험 명령 직전의 재인증(act OPS_COMMAND). 대화상자를 약속(Promise) 하나로 감싸 요청 흐름(command-actions.ts)이 토큰을 기다리게 한다.
import { useCallback, useRef, useState } from 'react';

export function useReauthPrompt() {
  const [isReauthOpen, setReauthOpen] = useState(false);
  const reauthResolve = useRef<((token: string | null) => void) | null>(null);

  /** 재인증 대화상자를 띄워 토큰을 돌려준다(닫으면 null). 토큰은 화면 상태에 두지 않는다 */
  const promptReauth = useCallback(
    () =>
      new Promise<string | null>((resolve) => {
        reauthResolve.current?.(null);
        reauthResolve.current = resolve;
        setReauthOpen(true);
      }),
    [],
  );
  const finishReauth = (token: string | null) => {
    const r = reauthResolve.current;
    reauthResolve.current = null;
    setReauthOpen(false);
    r?.(token);
  };

  return { isReauthOpen, promptReauth, finishReauth };
}
