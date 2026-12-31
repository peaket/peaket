// 결정 기록 한 건. 확인 대기인 것만 고칠 수 있다(analytics §10.3).
import type { ReactNode } from 'react';
import type { DecisionRecord } from '@peaket/api-client/model';
import { EventName } from '@/features/event-picker';
import { StaffName } from '@/features/staff-name';
import { kstDateTime } from '@/shared/lib/kst';
import { effectText, EVIDENCE_TEXT, KIND_TEXT, RESPONSE_TEXT, RESULT_CLASS, RESULT_TEXT, STATUS_BADGE, STATUS_TEXT } from '../../model/decision-text';
import { ruleLabel } from '../../model/report-text';

export type DecisionChange = 'check' | 'response' | 'withdraw';

function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="dash-decision-line">
      <dt className="muted">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export function DecisionCard({ decision, onChange }: { decision: DecisionRecord; onChange: ((change: DecisionChange) => void) | null }) {
  const status = decision.status ?? 'AWAITING_CHECK';
  const isPartnerDecision = decision.kind === 'PARTNER_RECOMMENDATION';
  return (
    <article className="widget">
      <div className="widget-head wrap">
        <span className={STATUS_BADGE[status]}>{STATUS_TEXT[status]}</span>
        {decision.checkResult ? <span className={RESULT_CLASS[decision.checkResult]}>{RESULT_TEXT[decision.checkResult]}</span> : null}
        <h2 className="t-sm fw-b">{decision.kind ? KIND_TEXT[decision.kind] : '결정'}</h2>
        <span className="t-xs muted">
          {kstDateTime(decision.decidedAt)} · <StaffName accountId={decision.decidedBy} />
        </span>
        {onChange && status === 'AWAITING_CHECK' ? (
          <div className="actions wrap">
            {isPartnerDecision ? (
              <button className="btn btn-outline btn-sm" type="button" onClick={() => onChange('response')}>
                파트너 응답 적기
              </button>
            ) : null}
            <button className="btn btn-outline btn-sm" type="button" onClick={() => onChange('withdraw')}>
              철회
            </button>
            <button className="btn btn-secondary btn-sm" type="button" onClick={() => onChange('check')}>
              확인 결과 정하기
            </button>
          </div>
        ) : null}
      </div>
      <dl className="widget-body t-sm">
        <Line label="회차">{decision.eventId ? <EventName eventId={decision.eventId} /> : '—'}</Line>
        <Line label="계기">{decision.fraudRuleTrialId ? ruleLabel(decision.triggerRule) : `${ruleLabel(decision.triggerRule)} · 걸림 · ${decision.triggerStage ?? '—'}`}</Line>
        <Line label="분석 요약">
          <span className="dash-prewrap">{decision.summary}</span>
        </Line>
        <Line label="결정">
          <span className="dash-prewrap fw-b">{decision.decision}</span>
        </Line>
        <Line label="기대 효과">{effectText(decision.expectedEffect)}</Line>
        <Line label="근거 강도">{decision.evidenceStrength ? EVIDENCE_TEXT[decision.evidenceStrength] : '—'}</Line>
        {decision.revertCondition ? (
          <Line label="되돌릴 조건">
            <span className="dash-prewrap">{decision.revertCondition}</span>
          </Line>
        ) : null}
        {decision.ref ? <Line label="관련 문서">{decision.ref}</Line> : null}
        {isPartnerDecision ? <Line label="파트너에게 보일 글">{decision.partnerNote ? <span className="dash-prewrap">{decision.partnerNote}</span> : '없음(파트너에게 보이지 않음)'}</Line> : null}
        {isPartnerDecision ? <Line label="파트너 응답">{decision.partnerResponse ? RESPONSE_TEXT[decision.partnerResponse] : '아직 적지 않음'}</Line> : null}
      </dl>
    </article>
  );
}
