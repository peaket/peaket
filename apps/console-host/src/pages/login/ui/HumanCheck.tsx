// 로그인 1단계의 사람 확인 자리(SCR-028, auth-controls §2.3, ADR-0590). 동의를 받은 뒤에만 창을 띄운다.
// 동의하지 않으면 업무 이메일 링크와 인증 앱 코드로 본인을 확인하고, 30분 동안 사람 확인 없이 로그인한다.
import { useEffect, useRef, useState } from 'react';
import type { HumanCheckProblem } from '@/features/human-check';

export type HumanCheckTrouble = HumanCheckProblem | 'service-down';

const TROUBLE_TEXT: Readonly<Record<HumanCheckTrouble, string>> = {
  unavailable: '사람 확인 창을 불러오지 못했습니다. 광고 차단 같은 확장 기능을 끄거나 잠시 뒤 다시 해 주세요',
  failed: '사람 확인에 실패했습니다. 다시 해 주세요',
  expired: '사람 확인 시간이 지났습니다. 다시 해 주세요',
  'service-down': '사람 확인 서비스에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요',
};

/** 국외 이전 동의에서 알리는 것(개인정보 보호법 §28의8 ②). 파트너 로그인과 같은 내용이다 */
const CONSENT_ITEMS: readonly { term: string; desc: string }[] = [
  { term: '받는 곳', desc: 'Cloudflare, Inc.(cloudflare.com/privacypolicy)' },
  { term: '보내는 항목', desc: 'IP 주소, 브라우저와 기기 정보, 사람 확인 신호. 이메일과 비밀번호는 보내지 않습니다' },
  { term: '나라·때·방법', desc: '미국·영국·싱가포르·호주·독일·포르투갈·프랑스·일본·캐나다·네덜란드·아랍에미리트·인도·멕시코·말레이시아·스웨덴. 창을 띄울 때 브라우저가 바로 보냅니다' },
  { term: '목적과 보유 기간', desc: '사람인지 봇인지 가리기. Cloudflare는 자기 탐지 기능을 고치는 데도 씁니다. 보유 기간은 Cloudflare 처리방침이 정합니다' },
  { term: '거부권과 불이익', desc: '동의하지 않아도 됩니다. 업무 이메일로 받은 링크에서 인증 앱 코드를 넣으면 30분 동안 사람 확인 없이 로그인할 수 있습니다' },
];

export interface HumanCheckProps {
  agreed: boolean;
  onAgree: () => void;
  onDecline: () => void;
  /** 링크를 보낸 결과 글. 없으면 아직 보내지 않았다 */
  declineNote: string | null;
  trouble: HumanCheckTrouble | null;
  onToken: (token: string) => void;
  onTrouble: (trouble: HumanCheckTrouble) => void;
  onAgain: () => void;
}

export function HumanCheck({ agreed, onAgree, onDecline, declineNote, trouble, onToken, onTrouble, onAgain }: HumanCheckProps) {
  return (
    <div className="field" role="group" aria-labelledby="lg-hc-l">
      <span className="label" id="lg-hc-l">사람 확인</span>
      {!agreed ? (
        <div className="col" style={{ gap: 12 }}>
          <p className="t-sm">로그인 실패가 반복되어 사람 확인이 필요합니다. 사람 확인은 Cloudflare가 만든 도구로 합니다. 도구를 띄우면 아래 정보가 국외로 가므로 먼저 동의를 받습니다</p>
          <dl className="col" style={{ gap: 8 }}>
            {CONSENT_ITEMS.map((it) => (
              <div key={it.term} className="col" style={{ gap: 2 }}>
                <dt className="t-xs fw-b muted">{it.term}</dt>
                <dd className="t-sm">{it.desc}</dd>
              </div>
            ))}
          </dl>
          <button className="btn btn-outline btn-block" type="button" onClick={onAgree}>동의하고 사람 확인하기</button>
          <button className="btn btn-outline btn-block" type="button" onClick={onDecline}>동의하지 않고 이메일로 확인하기</button>
          {declineNote ? <p className="t-sm" role="status">{declineNote}</p> : null}
        </div>
      ) : trouble === null ? (
        <HumanCheckWindow onToken={onToken} onTrouble={onTrouble} />
      ) : (
        <>
          <span className="error-msg" role="alert">
            <i className="ic ic-alert-circle" aria-hidden="true" />
            {TROUBLE_TEXT[trouble]}
          </span>
          <button className="btn btn-outline btn-block" type="button" onClick={onAgain}>사람 확인 다시 하기</button>
        </>
      )}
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
  return <div ref={slot} style={{ minHeight: 65 }} />;
}

/** 지금 필요한 사람 확인 하나. round가 바뀌면 창을 새로 띄운다. token은 마친 뒤 보내기 전까지만 있다 */
interface Round {
  round: number;
  token: string | null;
  trouble: HumanCheckTrouble | null;
}

/** 서버가 사람 확인을 요구했는가. 토큰은 한 번 쓰면 끝이라, 토큰을 실어 보내고 실패하면 새로 받는다. 잠겼으면(423) 필요 없다 */
const isNeeded = (f: { status: number; type: string; humanCheckRequired?: boolean }, sentToken: boolean): boolean =>
  f.status !== 423 && (f.humanCheckRequired ?? (f.status === 428 || f.type === 'human-check-unavailable' || sentToken));

/** 로그인 화면이 쓰는 사람 확인 상태. 동의는 이 화면을 떠날 때까지 유지하고, 다시 열면 새로 묻는다 */
export function useHumanCheck() {
  const [round, setRound] = useState<Round | null>(null);
  const [agreed, setAgreed] = useState(false);
  const open = (trouble: HumanCheckTrouble | null) => setRound((now) => ({ round: (now?.round ?? 0) + 1, token: null, trouble }));
  return {
    token: round?.token ?? null,
    /** 확인이 필요한데 아직 마치지 않았다: 보내지 않는다 */
    isPending: round !== null && round.token === null,
    clear: () => setRound(null),
    /** 1단계가 실패한 뒤: 필요하면 창을 새로 띄우고, 아니면 거둔다 */
    afterFailure(f: { status: number; type: string; humanCheckRequired?: boolean }) {
      if (isNeeded(f, round?.token != null)) open(f.type === 'human-check-unavailable' ? 'service-down' : null);
      else setRound(null);
    },
    render(o: { onDecline: () => void; declineNote: string | null }) {
      if (!round) return null;
      return (
        <HumanCheck
          key={round.round}
          agreed={agreed}
          onAgree={() => setAgreed(true)}
          onDecline={o.onDecline}
          declineNote={o.declineNote}
          trouble={round.trouble}
          onToken={(token) => setRound((now) => now && { ...now, token })}
          onTrouble={(trouble) => setRound((now) => now && { ...now, token: null, trouble })}
          onAgain={() => open(null)}
        />
      );
    },
  };
}
