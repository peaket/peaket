// SCR-070 사건 만들기 확인 대화상자.
import { Overlay } from '@/shared/ui/Overlay';
import { REASON_OPTIONS, type ClusterRow } from '../model/investigations';
import type { CaseCreation } from '../model/use-case-creation';

export interface CreateCaseDialogProps {
  cluster: ClusterRow;
  creation: CaseCreation;
  busy: boolean;
}

export function CreateCaseDialog({ cluster, creation, busy }: CreateCaseDialogProps) {
  return (
    <Overlay onClose={() => (busy ? undefined : creation.close())}>
      <section className="dialog col" role="dialog" aria-modal="true" aria-labelledby="fc-new-h" style={{ gap: 12, maxWidth: 480 }}>
        <h2 className="dialog-title" id="fc-new-h">사건 만들기</h2>
        <p className="t-sm">계정 {cluster.accountCount}개 · 구매 {cluster.purchaseCount} / 한도 {cluster.limitPerPerson} · 공유 속성 {cluster.sharedAttributes.join('·') || '없음'}</p>
        <label className="field">
          <span className="label">사유 범주 (필수)</span>
          <select className="input" value={creation.reason} onChange={(e) => creation.setReason(e.target.value)}>
            <option value="">고르세요</option>
            {REASON_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>
        <p className="t-xs muted">사건을 만들어도 팬 계정·티켓은 바뀌지 않습니다. 양도 잠금은 소명을 요청할 때 겁니다.</p>
        <div className="dialog-actions">
          <button className="btn btn-outline" type="button" disabled={busy} onClick={creation.close}>닫기</button>
          <button className="btn btn-primary" type="button" disabled={busy || creation.reason === ''} onClick={() => void creation.create(cluster.clusterId)}>사건을 만들고 조사를 시작합니다</button>
        </div>
      </section>
    </Overlay>
  );
}
