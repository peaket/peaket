// SCR-067 세션 카드. 세션 가명·범주·타임라인은 글자 노드로만 그린다(ASVS 3.2.2).
import { bandLabel, EVIDENCE_KINDS, formatKst, stepLabel, type SampleRow } from '../model/review';

export function SampleCard({ sample }: { sample: SampleRow }) {
  return (
    <section className="widget span-8" aria-labelledby="bot-review-card">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="bot-review-card">세션 카드</h2>
        <span className="actions"><span className="badge badge-outline">가명 참조값만 표시</span></span>
      </div>
      <div className="widget-body col" style={{ padding: 16, gap: 16 }}>
        <dl className="row wrap" style={{ gap: '12px 32px', alignItems: 'flex-start', margin: 0 }}>
          <div className="col" style={{ gap: 4 }}>
            <dt className="eyebrow">세션 가명</dt>
            <dd className="mono t-md fw-b" style={{ margin: 0 }}>{sample.sessionRef}</dd>
          </div>
          {sample.riskBand !== null ? (
            <div className="col" style={{ gap: 4 }}>
              <dt className="eyebrow">위험 점수 범주</dt>
              <dd style={{ margin: 0 }}><span className="badge">{bandLabel(sample.riskBand)}</span></dd>
            </div>
          ) : null}
          {sample.behaviorSummaryBand !== null ? (
            <div className="col" style={{ gap: 4 }}>
              <dt className="eyebrow">행동 신호 요약 범주</dt>
              <dd style={{ margin: 0 }}>{bandLabel(sample.behaviorSummaryBand)}</dd>
            </div>
          ) : null}
        </dl>
        <div className="divider" />
        <div className="col" style={{ gap: 8 }}>
          <h3 className="eyebrow">세션 타임라인</h3>
          {sample.timeline.length === 0 ? (
            <p className="t-sm muted">기록된 타임라인이 없습니다.</p>
          ) : (
            <ol className="timeline">
              {sample.timeline.map((t, i) => (
                <li className="tl-item" key={`${t.step}-${i}`}>
                  <span className="tl-dot info" aria-hidden="true" />
                  <div className="row" style={{ gap: 10, alignItems: 'baseline' }}>
                    <span className="mono t-xs muted" style={{ width: 132, flex: 'none' }}>{formatKst(t.at)}</span>
                    <span className="t-sm">{stepLabel(t.step)}</span>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>
        {sample.evidenceAvailable.length > 0 ? (
          <div className="col" style={{ gap: 6 }}>
            <h3 className="eyebrow">행동 요약 밖의 근거(있는 것만)</h3>
            <p className="t-sm">{sample.evidenceAvailable.map((e) => EVIDENCE_KINDS.find((x) => x.kind === e)?.label ?? '그 밖').join(' · ')}</p>
          </div>
        ) : null}
        <p className="t-xs muted">원시 신호 값, 위험 점수, 판정 기준의 세부 가중치는 보이지 않습니다.</p>
      </div>
    </section>
  );
}
