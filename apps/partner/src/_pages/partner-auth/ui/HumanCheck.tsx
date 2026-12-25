'use client';
// 로그인 1단계의 사람 확인 자리(CMP-047, d5 §6.1 '사람 확인', ADR-0519 결정 4). 부품이 붙으면 창 하나를 띄우고, 사라지면 거둔다.
// 창은 국외 이전에 동의한 뒤에만 띄운다(ADR-0590). 동의는 이 화면을 떠날 때까지 유지하고, 다시 열면 새로 묻는다.
// 한 창은 토큰 하나로 끝난다. 새 창이 필요하면 부르는 쪽이 key를 바꿔 새로 그린다. 토큰은 여기 두지 않고 바로 넘긴다.
import { useEffect, useRef, useState } from 'react';
import type { HumanCheckProblem } from '@/features/human-check';
import { HUMAN_CHECK_DOWN_TEXT } from '../model/login-live';

export type HumanCheckTrouble = HumanCheckProblem | 'service-down';

const TROUBLE_TEXT: Readonly<Record<HumanCheckTrouble, string>> = {
  unavailable: '사람 확인 창을 불러오지 못했습니다. 광고 차단 같은 확장 기능을 끄거나 잠시 뒤 다시 해 주세요',
  failed: '사람 확인에 실패했습니다. 다시 해 주세요',
  expired: '사람 확인 시간이 지났습니다. 다시 해 주세요',
  'service-down': HUMAN_CHECK_DOWN_TEXT,
};

/** 국외 이전 동의에서 알리는 것(개인정보 보호법 §28의8 ②). 팬 웹 추가 검증 화면(_pages/queue-verify/model/view.ts)과 같은 내용이다 */
const CONSENT_ITEMS: readonly { term: string; desc: string }[] = [
  { term: '받는 곳', desc: 'Cloudflare, Inc.(cloudflare.com/privacypolicy)' },
  { term: '보내는 항목', desc: 'IP 주소, 브라우저와 기기 정보, 사람 확인 신호. 이메일과 비밀번호는 보내지 않습니다' },
  { term: '나라·때·방법', desc: '미국·영국·싱가포르·호주·독일·포르투갈·프랑스·일본·캐나다·네덜란드·아랍에미리트·인도·멕시코·말레이시아·스웨덴. 창을 띄울 때 브라우저가 바로 보냅니다' },
  { term: '목적과 보유 기간', desc: '사람인지 봇인지 가리기. Cloudflare는 자기 탐지 기능을 고치는 데도 씁니다. 보유 기간은 Cloudflare 처리방침이 정합니다' },
  { term: '거부권과 불이익', desc: '동의하지 않아도 됩니다. 업무 이메일로 받은 링크에서 인증 앱 코드를 넣으면 30분 동안 사람 확인 없이 로그인할 수 있습니다' },
];

export interface HumanCheckProps {
  /** 이 화면에서 국외 이전에 동의했는가 */
  agreed: boolean;
  onAgree: () => void;
  /** 동의하지 않고 업무 이메일로 본인을 확인한다(해제 링크). 보일 글을 돌려준다 */
  onDecline: () => Promise<string>;
  trouble: HumanCheckTrouble | null;
  onToken: (token: string) => void;
  onTrouble: (trouble: HumanCheckTrouble) => void;
  onAgain: () => void;
}

export function HumanCheck({ agreed, onAgree, onDecline, trouble, onToken, onTrouble, onAgain }: HumanCheckProps) {
  return (
    <div className="field">
      <span className="label" id="s1-hc-l">
        사람 확인
      </span>
      {!agreed ? (
        <HumanCheckConsent onAgree={onAgree} onDecline={onDecline} />
      ) : trouble === null ? (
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

function HumanCheckConsent({ onAgree, onDecline }: Pick<HumanCheckProps, 'onAgree' | 'onDecline'>) {
  const [isSending, setIsSending] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const decline = async () => {
    if (isSending) return;
    setIsSending(true);
    setNote(await onDecline());
    setIsSending(false);
  };
  return (
    <div className="card col" style={{ gap: 12, padding: 16 }} role="group" aria-labelledby="s1-hc-l">
      <p className="t-sm">사람 확인은 Cloudflare가 만든 도구로 합니다. 도구를 띄우면 아래 정보가 국외로 가므로 먼저 동의를 받습니다</p>
      <dl className="col" style={{ gap: 8 }}>
        {CONSENT_ITEMS.map((it) => (
          <div key={it.term} className="col" style={{ gap: 2 }}>
            <dt className="t-xs fw-b muted">{it.term}</dt>
            <dd className="t-sm">{it.desc}</dd>
          </div>
        ))}
      </dl>
      <button className="btn btn-outline btn-block" type="button" onClick={onAgree}>
        동의하고 사람 확인하기
      </button>
      <button className="btn btn-outline btn-block" type="button" aria-busy={isSending || undefined} onClick={() => void decline()}>
        동의하지 않고 이메일로 확인하기
      </button>
      {note ? (
        <p className="t-sm" role="status">
          {note}
        </p>
      ) : null}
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
