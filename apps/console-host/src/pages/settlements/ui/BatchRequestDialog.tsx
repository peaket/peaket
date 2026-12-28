// SCR-049 지급 묶음 확인 요청 창. 보류·이의로 빠지는 정산서를 먼저 보이고, 포트원은 지급대행 계좌 잔액과 본 시각을 함께 적는다.
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Overlay } from '@/shared/ui/Overlay';
import { requestPreview } from '../model/excluded-statements';
import { STATEMENT_LIMIT, statementsQuery } from '../model/payout-queries';
import { formatDateKst, holdLabel, PG_STORE_LABEL, promoterText, statusLabel, storeLabel, won } from '../model/settlement-payout';
import type { BatchRequest, BatchRequestForm } from '../model/use-batch-request';
import { StatementTarget } from './StatementTarget';

export interface BatchRequestDialogProps {
  request: BatchRequest;
  payoutDate: string;
  busy: boolean;
}

export function BatchRequestDialog({ request, payoutDate, busy }: BatchRequestDialogProps) {
  const { form, change, closeRequest, requestBatch, problem } = request;
  const isPortone = form.pg === 'PORTONE';
  return (
    <Overlay onClose={busy ? undefined : closeRequest}>
      <form
        className="dialog desk-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="request-title"
        style={{ maxWidth: 560 }}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void requestBatch();
        }}
      >
        <h2 className="dialog-title" id="request-title">{formatDateKst(payoutDate)} 지급 묶음 확인을 요청합니다</h2>
        <div className="field">
          <label className="label" htmlFor="request-pg">결제사</label>
          <select id="request-pg" className="input" value={form.pg} onChange={(e) => change({ pg: e.target.value as BatchRequestForm['pg'] })}>
            <option value="TOSS">토스페이먼츠</option>
            <option value="PORTONE">포트원</option>
          </select>
        </div>
        {isPortone ? null : (
          <div className="field">
            <label className="label" htmlFor="request-store">결제 상점</label>
            <select id="request-store" className="input" value={form.pgStore} onChange={(e) => change({ pgStore: e.target.value as BatchRequestForm['pgStore'] })}>
              {Object.entries(PG_STORE_LABEL).map(([store, label]) => (
                <option key={store} value={store}>{label}</option>
              ))}
            </select>
          </div>
        )}
        <ExcludedStatements payoutDate={payoutDate} pg={form.pg} pgStore={isPortone ? 'STANDARD' : form.pgStore} />
        {isPortone ? (
          <>
            <div className="field">
              <label className="label" htmlFor="request-balance">포트원 지급대행 계좌 잔액(원) <span className="opt">(필수)</span></label>
              <input id="request-balance" className="input" type="text" inputMode="numeric" value={form.portoneAmount} onChange={(e) => change({ portoneAmount: e.target.value })} aria-describedby="request-balance-h" />
              <span className="hint" id="request-balance-h">포트원 콘솔 &gt; 파트너정산 &gt; 정산 내역 관리 &gt; 내 가상계좌에서 지급대행 계좌를 골라 잔액을 조회한 뒤 적어 주세요.</span>
            </div>
            <div className="field">
              <label className="label" htmlFor="request-observed">본 시각(KST) <span className="opt">(필수)</span></label>
              <input id="request-observed" className="input" type="datetime-local" value={form.observedAt} onChange={(e) => change({ observedAt: e.target.value })} />
            </div>
            <p className="t-xs muted">적은 잔액은 PEAKET이 검증할 수 없어 지급을 미루는 쪽으로만 씁니다. 입력한 분과 값, 본 시각은 묶음과 감사 로그에 남습니다.</p>
          </>
        ) : null}
        {problem ? <p className="error-msg" role="alert">{problem}</p> : null}
        <div className="dialog-actions">
          <button className="btn btn-outline" type="button" onClick={closeRequest} disabled={busy}>닫기</button>
          <button className="btn btn-primary" type="submit" disabled={busy}>확인을 요청합니다</button>
        </div>
      </form>
    </Overlay>
  );
}

/** 요청하기 전에 확인할 목록. 읽지 못해도 요청은 막지 않는다(무엇을 뺄지는 서버가 다시 판정한다) */
function ExcludedStatements({ payoutDate, pg, pgStore }: Pick<BatchRequestForm, 'pg' | 'pgStore'> & { payoutDate: string }) {
  const { data, isError, refetch } = useQuery({ ...statementsQuery({ payoutDate, pg, pgStore }) });
  const [isAll, setAll] = useState(false);
  if (!data) {
    if (!isError) return <p className="t-sm muted" role="status">빠지는 정산서를 확인하는 중…</p>;
    return (
      <div className="row wrap" role="alert" style={{ gap: 8 }}>
        <p className="t-sm">빠지는 정산서를 불러오지 못했습니다.</p>
        <button className="btn btn-outline btn-sm" type="button" onClick={() => void refetch()}>다시 시도</button>
      </div>
    );
  }
  const { included, excluded, includedAmount } = requestPreview(data);
  const shown = isAll ? excluded : excluded.slice(0, 5);
  return (
    <section className="card-flat pad col" style={{ gap: 8 }} aria-label="이번 묶음에서 빠지는 정산서">
      <p className="t-sm">
        {storeLabel({ pg, pgStore })} · 지금 확정된 정산서 <strong>{included.length}건 {won(includedAmount)}</strong> · 빠지는 정산서 <strong>{excluded.length}건</strong>
      </p>
      {excluded.length === 0 ? <p className="t-xs muted">보류나 이의로 빠지는 정산서가 없습니다.</p> : null}
      <ul className="col" style={{ gap: 4 }}>
        {shown.map((s) => (
          <li key={s.statementId} className="t-xs">
            {promoterText(s.promoterName)} · <StatementTarget statement={s} /> · <span className="num">{won(s.payoutAmount)}</span> · {s.status === 'HELD' ? holdLabel(s.holdReason) : statusLabel(s.status)}
          </li>
        ))}
      </ul>
      {excluded.length > shown.length ? <button className="btn btn-ghost btn-sm" type="button" style={{ alignSelf: 'flex-start' }} onClick={() => setAll(true)}>빠지는 정산서 {excluded.length}건 모두 보기</button> : null}
      {data.length >= STATEMENT_LIMIT ? <p className="t-xs muted">정산서가 {STATEMENT_LIMIT}건을 넘어 일부만 셌습니다. 마지막 금액은 요청한 뒤 묶음 상세에서 확인하세요.</p> : null}
    </section>
  );
}
