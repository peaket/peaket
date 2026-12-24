// SCR-045 문의 건 상세의 '문의 보관' 패널(ADR-0551). 지우는 날과 보전 표시를 보이고, CS 담당자가 표시를 바꾼다.
import { useState } from 'react';
import { HOLD_LABEL, type InquiryHold, type InquiryRetention } from '../model/inquiry-retention';

export function InquiryRetentionPanel({ retention, editable, busy, error, onSave }: { retention: InquiryRetention; editable: boolean; busy: boolean; error: string | null; onSave: (hold: InquiryHold | null) => void }) {
  const [choice, setChoice] = useState<InquiryHold | ''>(retention.hold ?? '');
  const now = retention.hold ? `지우지 않고 보전합니다. 까닭: ${HOLD_LABEL[retention.hold]}` : retention.purgeText ? `${retention.purgeText}이 지나면 지웁니다` : '문의를 닫으면 지우는 날이 정해집니다';
  return (
    <section aria-labelledby="h-inquiry-retention" className="col" style={{ gap: 8 }}>
      <h3 className="t-sm fw-b" id="h-inquiry-retention">
        문의 보관
      </h3>
      <p className="t-sm">{now}</p>
      {editable ? (
        <div className="row wrap" style={{ gap: 8, alignItems: 'flex-end' }}>
          <label className="field" style={{ flex: '1 1 240px' }}>
            <span className="field-label">보전 표시(표시한 동안 기한이 지나도 지우지 않습니다)</span>
            <select className="input" value={choice} onChange={(e) => setChoice(e.target.value === 'DISPUTE' || e.target.value === 'INVESTIGATION' ? e.target.value : '')}>
              <option value="">표시 없음</option>
              <option value="DISPUTE">{HOLD_LABEL.DISPUTE}</option>
              <option value="INVESTIGATION">{HOLD_LABEL.INVESTIGATION}</option>
            </select>
          </label>
          <button className="btn btn-outline" type="button" disabled={busy || choice === (retention.hold ?? '')} onClick={() => onSave(choice === '' ? null : choice)}>
            표시 저장
          </button>
        </div>
      ) : null}
      {error ? (
        <p className="t-sm" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}
