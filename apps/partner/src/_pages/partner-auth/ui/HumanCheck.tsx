'use client';
// 로그인 1단계의 사람 확인 자리(CMP-047, d5 §6.1 '사람 확인', ADR-0519 결정 4). 부품이 붙으면 창 하나를 띄우고, 사라지면 거둔다.
// 한 창은 토큰 하나로 끝난다. 새 창이 필요하면 부르는 쪽이 key를 바꿔 새로 그린다. 토큰은 여기 두지 않고 바로 넘긴다.
import { useEffect, useRef } from 'react';
import type { HumanCheckProblem } from '@/features/human-check';
import { HUMAN_CHECK_DOWN_TEXT } from '../model/login-live';

export type HumanCheckTrouble = HumanCheckProblem | 'service-down';

const TROUBLE_TEXT: Readonly<Record<HumanCheckTrouble, string>> = {
  unavailable: '사람 확인 창을 불러오지 못했습니다. 광고 차단 같은 확장 기능을 끄거나 잠시 뒤 다시 해 주세요',
  failed: '사람 확인에 실패했습니다. 다시 해 주세요',
  expired: '사람 확인 시간이 지났습니다. 다시 해 주세요',
  'service-down': HUMAN_CHECK_DOWN_TEXT,
};

export interface HumanCheckProps {
  trouble: HumanCheckTrouble | null;
  onToken: (token: string) => void;
  onTrouble: (trouble: HumanCheckTrouble) => void;
  onAgain: () => void;
}

export function HumanCheck({ trouble, onToken, onTrouble, onAgain }: HumanCheckProps) {
  return (
    <div className="field">
      <span className="label" id="s1-hc-l">
        사람 확인
      </span>
      {trouble === null ? (
        <HumanCheckWindow onToken={onToken} onTrouble={onTrouble} />
      ) : (
        <>
          <span className="error-msg" role="alert">
            <i className="ic ic-alert-circle" aria-hidden="true" />
            {TROUBLE_TEXT[trouble]}
          </span>
          <button className="btn btn-outline btn-block" type="button" onClick={onAgain}>
            사람 확인 다시 하기
          </button>
        </>
      )}
      <span className="hint" id="s1-hc-h">
        로그인 실패가 반복되어 사람 확인을 마친 뒤 다시 시도합니다. 5회 연속 실패하면 계정이 잠깁니다
      </span>
    </div>
  );
}

function HumanCheckWindow({ onToken, onTrouble }: Pick<HumanCheckProps, 'onToken' | 'onTrouble'>) {
  const slot = useRef<HTMLDivElement>(null);
  const handlers = useRef({ onToken, onTrouble });
  handlers.current = { onToken, onTrouble };

  useEffect(() => {
    // StrictMode는 효과를 두 번 돌린다. 첫 번째 것은 끊겨 창을 띄우지 않는다
    const leaving = new AbortController();
    const report = (trouble: HumanCheckTrouble) => {
      if (!leaving.signal.aborted) handlers.current.onTrouble(trouble);
    };
    import('@/features/human-check')
      .then(({ openHumanCheck }) => openHumanCheck(slot.current!, { onToken: (token) => handlers.current.onToken(token), onProblem: report }, leaving.signal))
      .catch(() => report('unavailable'));
    return () => leaving.abort();
  }, []);

  return <div ref={slot} role="group" aria-labelledby="s1-hc-l" aria-describedby="s1-hc-h" style={{ minHeight: 65 }} />;
}
