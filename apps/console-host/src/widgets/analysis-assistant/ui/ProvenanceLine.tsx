// 답마다 늘 보이는 출처·이해한 뜻·기간과, AI가 쓴 계산의 건 조건·합계 확인(ADR-0669 결정 12·14). 단추 뒤에 숨기지 않는다.
import type { AnalysisProvenance } from '@peaket/api-client/model';
import { UNTRANSLATED, conditionText, sourceText, tierTotalText } from '../model/assistant-text';

export interface ProvenanceLineProps {
  provenance: AnalysisProvenance;
}

export function ProvenanceLine({ provenance }: ProvenanceLineProps) {
  const isAiQuery = provenance.source === 'AI_SQL';
  const conditions = conditionText(provenance);
  const tierTotals = tierTotalText(provenance);
  return (
    <div className="col t-xs" style={{ gap: 4 }}>
      <p className="row wrap" style={{ gap: 6 }}>
        <span className={`badge ${isAiQuery ? 'badge-warning' : 'badge-outline'}`}>{sourceText(provenance.source)}</span>
        {provenance.needsCheck ? <span className="badge badge-warning">확인 필요</span> : null}
        <span>{provenance.restated}</span>
        <span className="muted">{`· ${provenance.period} · ${provenance.closeStage}`}</span>
      </p>
      {conditions ? <p>{conditions}</p> : null}
      {provenance.hasUntranslatedCondition ? <p className="fw-b">{UNTRANSLATED}</p> : null}
      {tierTotals ? <p>{tierTotals}</p> : null}
    </div>
  );
}
