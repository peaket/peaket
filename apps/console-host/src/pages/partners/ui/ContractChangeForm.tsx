// SCR-065 계약 조건 변경 요청의 입력 칸. 바꿀 칸만 적는다.
import { useLayout } from '@/shared/lib/layout';
import { formatBp, type GuaranteeKind } from '../model/contracts';
import type { ContractPeriod } from '../model/promoter-queries';
import type { ContractChange } from '../model/use-contract-change';

export function ContractChangeForm({ current, change }: { current: ContractPeriod; change: ContractChange }) {
  const isPhone = useLayout() === 'phone';
  const { draft } = change;
  return (
    <form
      className="card-flat col"
      style={{ gap: 10, padding: 14 }}
      aria-labelledby="h-change"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void change.send();
      }}
    >
      <h3 className="t-sm fw-b" id="h-change">계약 조건 변경 요청</h3>
      <div style={{ display: 'grid', gridTemplateColumns: isPhone ? '1fr' : 'repeat(3,minmax(0,1fr))', gap: 12 }}>
        <label className="field">
          <span className="label">수수료율(%) — 바꿀 때만</span>
          <input className="input" inputMode="decimal" value={draft.rate} onChange={(e) => change.edit({ rate: e.target.value })} placeholder={formatBp(current.commissionRateBp)} />
        </label>
        <label className="field">
          <span className="label">보증 비율(%) — 바꿀 때만</span>
          <input className="input" inputMode="decimal" value={draft.guarantee} onChange={(e) => change.edit({ guarantee: e.target.value })} placeholder={formatBp(current.guaranteeRateBp)} />
        </label>
        <label className="field">
          <span className="label">보증 종류 — 바꿀 때만</span>
          <select className="input" value={draft.kind} onChange={(e) => change.edit({ kind: e.target.value as GuaranteeKind | '' })}>
            <option value="">그대로</option>
            <option value="DEPOSIT">보증금</option>
            <option value="PERFORMANCE_BOND">이행보증보험</option>
          </select>
        </label>
      </div>
      <label className="field">
        <span className="label">변경 사유(1~2,000자)</span>
        <textarea className="textarea" rows={3} value={draft.reason} maxLength={2000} onChange={(e) => change.edit({ reason: e.target.value })} />
      </label>
      <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
        <button className="btn btn-outline" type="button" onClick={change.close}>취소</button>
        <button className="btn btn-primary" type="submit" disabled={change.isBusy}>변경 요청 보내기</button>
      </div>
    </form>
  );
}
