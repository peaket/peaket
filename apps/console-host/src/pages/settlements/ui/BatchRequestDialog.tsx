// SCR-049 지급 묶음 확인 요청 창. 포트원은 지급대행 계좌 잔액과 본 시각을 함께 적는다.
import { Overlay } from '@/shared/ui/Overlay';
import { PG_STORE_LABEL, type PgStore } from '../model/settlement-payout';
import type { BatchRequest } from '../model/use-batch-request';

export function BatchRequestDialog({ request, busy }: { request: BatchRequest; busy: boolean }) {
  const { form, change, closeRequest, requestBatch } = request;
  return (
    <Overlay onClose={closeRequest}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="request-title" style={{ maxWidth: 520 }}>
        <h2 className="dialog-title" id="request-title">지급 묶음 확인을 요청합니다</h2>
        <div className="field">
          <label className="label" htmlFor="request-pg">결제사</label>
          <select id="request-pg" className="input" value={form.pg} onChange={(e) => change({ pg: e.target.value as 'TOSS' | 'PORTONE' })}>
            <option value="TOSS">토스페이먼츠</option>
            <option value="PORTONE">포트원</option>
          </select>
        </div>
        {form.pg === 'TOSS' ? (
          <div className="field">
            <label className="label" htmlFor="request-store">결제 상점</label>
            <select id="request-store" className="input" value={form.pgStore} onChange={(e) => change({ pgStore: e.target.value as PgStore })}>
              {Object.entries(PG_STORE_LABEL).map(([store, label]) => (
                <option key={store} value={store}>{label}</option>
              ))}
            </select>
          </div>
        ) : null}
        {form.pg === 'PORTONE' ? (
          <>
            <div className="field">
              <label className="label" htmlFor="request-balance">포트원 지급대행 계좌 잔액(원) <span className="opt">(필수)</span></label>
              <input id="request-balance" className="input" type="text" inputMode="numeric" value={form.portoneAmount} onChange={(e) => change({ portoneAmount: e.target.value })} aria-describedby="request-balance-h" />
              <span className="hint" id="request-balance-h">포트원 콘솔 &gt; 파트너정산 &gt; 정산 내역 관리 &gt; 내 가상계좌에서 지급대행 계좌를 골라 잔액을 조회한 뒤 적어 주세요.</span>
            </div>
            <div className="field">
              <label className="label" htmlFor="request-observed">본 시각 <span className="opt">(필수)</span></label>
              <input id="request-observed" className="input" type="datetime-local" value={form.observedAt} onChange={(e) => change({ observedAt: e.target.value })} />
            </div>
          </>
        ) : null}
        <p className="t-xs muted">적은 잔액은 PEAKET이 검증할 수 없어 지급을 미루는 쪽으로만 씁니다. 입력한 분과 값, 본 시각은 묶음과 감사 로그에 남습니다.</p>
        <div className="dialog-actions">
          <button className="btn btn-outline" type="button" onClick={closeRequest}>닫기</button>
          <button className="btn btn-primary" type="button" disabled={busy} onClick={() => void requestBatch()}>확인을 요청합니다</button>
        </div>
      </div>
    </Overlay>
  );
}
