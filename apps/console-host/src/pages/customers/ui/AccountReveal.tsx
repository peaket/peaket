// SCR-066 계정 요약의 [열람] 단추와 보존 끝 안내(F-06-5 K2, d5 §7.14, d5 CMP-001 disabled-with-reason).
// 막은 단추는 까닭을 함께 보인다: 단추 곁에 까닭 글을 두고 aria-describedby·title이 같은 글을 가리킨다.
// state는 model/reveal.ts revealStateOf의 결과다. 서버 글은 쓰지 않고 화면 모델의 글만 글자 노드로 그린다.
import type { RevealState } from '../model/reveal';

const WHY_ID = 'fan-reveal-why';

export function AccountRevealButton({ state, onReveal }: { state: RevealState; onReveal: () => void }) {
  const why = state.enabled ? null : state.reason;
  return (
    <span className="row" style={{ gap: 8, alignItems: 'center' }}>
      {why ? (
        <span className="t-xs muted" id={WHY_ID}>
          {why}
        </span>
      ) : null}
      <button
        className="btn btn-outline btn-sm"
        type="button"
        onClick={state.enabled ? onReveal : undefined}
        disabled={!state.enabled}
        aria-describedby={why ? WHY_ID : undefined}
        title={why ?? undefined}
      >
        <i className="ic ic-eye" aria-hidden="true" /> 열람
      </button>
    </span>
  );
}

/** 보존 끝 계정의 안내. 보존 끝이 아니면 아무것도 그리지 않는다 */
export function RetentionNotice({ state }: { state: RevealState }) {
  if (!state.retentionEnded) return null;
  return (
    <div className="banner banner-info" role="status">
      <div className="banner-body">
        <span className="banner-title">보존 기간이 끝난 계정입니다</span>
        {state.reason} 이름·휴대폰 번호·이메일은 열 수 없고, 남은 이력만 봅니다.
      </div>
    </div>
  );
}
