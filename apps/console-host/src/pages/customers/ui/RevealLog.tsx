// SCR-066 계정의 가린 값을 연 뒤 보이는 열람 기록 한 줄.
import { kstClock } from '../model/fans';
import type { Revealed } from '../model/use-fan-reveal';

export function RevealLog({ revealed }: { revealed: Revealed }) {
  return (
    <section className="widget" aria-labelledby="h-log">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-log">
          열람 기록
        </h2>
        <span className="badge badge-outline">
          <i className="ic ic-shield" aria-hidden="true" />
          접속기록 점검 대상
        </span>
      </div>
      <div className="widget-body" aria-live="polite">
        <p className="row wrap" style={{ gap: '6px 12px' }}>
          <i className="ic ic-eye ic-16" aria-hidden="true" />
          <strong className="t-sm fw-b">
            열람 사유: {revealed.reason} · {kstClock(revealed.unmaskedAt)} KST
          </strong>
          <span className="t-sm muted">이름·휴대폰 번호·이메일은 사유를 남긴 열람에만 보입니다</span>
        </p>
      </div>
    </section>
  );
}
