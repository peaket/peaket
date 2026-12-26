// SCR-049 정산 지급 연결 화면(BAT-630 LCH-110, d5 §7.10, settlement §9).
// 지급일 탭은 GET /v1/ops/payout-batches, 상세는 GET /v1/ops/payout-batches/{batchId},
// 승인·반려는 승인 업무 경로, 확인 요청·포트원 실행 기록은 지급 묶음 경로를 부른다.
// viewer는 읽기만, operator는 확인 요청·실행 기록, commander는 재인증 뒤 승인·반려한다. CS 두 역할은 쓰지 않는다.
// 이 파일은 읽기와 배치만 한다. 쓰기 하나마다 model/use-*.ts가 창의 상태와 전송을 갖고, 알림과 '보내는 중'은 use-payout-desk가 나눠 준다.
import { ReauthDialog } from '@/features/admin-reauth/ReauthDialog';
import { NoAccess, ReadOnlyScope } from '@/features/screen-access';
import { useChosenRole } from '@/features/preview-host';
import { opsApiAvailable } from '@/shared/api';
import { failureOf } from '@/shared/api/ops-read';
import { problemText } from '../model/payout-problem';
import { canApprove, canRead, canRecordExecution, canRequest, formatDateKst } from '../model/settlement-payout';
import { useBatchDecision } from '../model/use-batch-decision';
import { useBatchRequest } from '../model/use-batch-request';
import { usePayoutDesk } from '../model/use-payout-desk';
import { usePayoutRead } from '../model/use-payout-read';
import { todayKst, usePayoutSelection } from '../model/use-payout-selection';
import { usePortoneExecution } from '../model/use-portone-execution';
import { useReceivableAction } from '../model/use-receivable-action';
import { useReceivablesRead } from '../model/use-receivables-read';
import { BatchDetailPanel } from './BatchDetailPanel';
import { BatchList } from './BatchList';
import { BatchRejectDialog } from './BatchRejectDialog';
import { BatchRequestDialog } from './BatchRequestDialog';
import { HoldList } from './HoldList';
import { KycNotices } from './KycNotices';
import { PortoneExecutionDialog } from './PortoneExecutionDialog';
import { ReceivableActionDialog } from './ReceivableActionDialog';
import { ReceivablePanel } from './ReceivablePanel';
import { StatementTable } from './StatementTable';

const TITLE = '정산 지급';

export function ConnectedPage() {
  const chosen = useChosenRole();
  const write = canRecordExecution(chosen);
  const approve = canApprove(chosen);
  const read = canRead(chosen);
  const canAsk = opsApiAvailable() && (!chosen || read);

  const desk = usePayoutDesk();
  const { notice, busy, load } = desk;
  const { payoutDate, selected, selectBatch, changeDate } = usePayoutSelection();
  const payouts = usePayoutRead({ payoutDate, selected, canAsk });
  const receivables = useReceivablesRead({ canAsk, setNotice: desk.setNotice });
  const failure = payouts.error ?? receivables.error ?? payouts.approvalsError;
  const isForbidden = failure !== null && failureOf(failure).status === 403;
  const { isLoading } = payouts;
  const isReady = !isLoading && failure === null;

  const request = useBatchRequest({ desk, payoutDate, write });
  const decision = useBatchDecision({ desk, selectedApproval: payouts.selectedApproval, approve });
  const portone = usePortoneExecution({ desk, selectedBatch: payouts.selectedBatch, write });
  const receivable = useReceivableAction(desk);
  const { receivableDialog } = receivable;

  if (chosen === 'cs_agent' || chosen === 'cs_lead' || (chosen && !read)) return <NoAccess title={TITLE} role={chosen} who="viewer·operator·commander" />;
  if (!opsApiAvailable()) return <section className="widget" role="alert"><div className="widget-body t-sm">관제 API 주소가 설정되지 않아 정산 지급을 부를 수 없습니다. 빌드의 <code>PEAKET_OPS_API_ORIGIN</code>을 확인해 주세요.</div></section>;
  if (isForbidden) return <NoAccess title={TITLE} role={chosen ?? 'viewer'} who="viewer·operator·commander" />;

  return (
    <ReadOnlyScope on={!!chosen && !write} role={chosen ?? 'viewer'} who="operator·commander">
      <div className="page-head">
        <div className="col" style={{ gap: 4 }}>
          <h1>{TITLE}</h1>
          <p className="t-sm muted">지급 묶음은 지급일 전 영업일 09:00에 만들고, 15:00까지 commander가 승인해야 그 지급일에 지급합니다.</p>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <label className="t-sm muted" htmlFor="payout-date">지급일</label>
          <input id="payout-date" className="input input-sm" type="date" value={payoutDate} onChange={(e) => changeDate(e.target.value)} />
          <button className="btn btn-outline" type="button" onClick={() => void load()} disabled={busy}>
            <i className="ic ic-refresh" aria-hidden="true" /> 새로 고침
          </button>
          <button className="btn btn-primary" type="button" onClick={request.openRequest} disabled={!canRequest(chosen)} aria-describedby="request-why">
            확인 요청
          </button>
        </div>
      </div>
      <p className="hint" id="request-why">{write ? '확인 요청은 operator·commander가 합니다. 승인은 commander가 재인증 뒤 합니다.' : '확인 요청과 실행 기록은 operator가 합니다.'}</p>

      {notice ? (
        <div className={`banner ${notice.tone === 'ok' ? 'banner-info' : 'banner-danger'}`} role={notice.tone === 'ok' ? 'status' : 'alert'} style={{ marginBottom: 12 }}>
          <div className="banner-body">{notice.text}</div>
        </div>
      ) : null}
      {isLoading ? <p className="t-sm muted" role="status">정산 지급을 불러오는 중…</p> : null}
      {failure ? <p className="t-sm" role="alert">{problemText(failure)}</p> : null}

      <div className="tabs" role="tablist" aria-label="지급일">
        {[payoutDate].map((d) => (
          <button key={d} className="tab is-active" type="button" role="tab" aria-selected="true">
            {formatDateKst(d)}
          </button>
        ))}
        <button className="tab" type="button" role="tab" aria-selected="false" onClick={() => changeDate(todayKst())}>오늘</button>
      </div>

      <div className="grid-12" style={{ rowGap: 16, alignItems: 'start', marginTop: 12 }}>
        <section className="span-8 col" style={{ gap: 16 }}>
          <BatchList payouts={payouts} payoutDate={payoutDate} isReady={isReady} onSelect={selectBatch} />
          <StatementTable statements={payouts.statements} payoutDate={payoutDate} isReady={isReady} />
        </section>

        <aside className="span-4 col" style={{ gap: 16 }}>
          <BatchDetailPanel payouts={payouts} approve={approve} write={write} busy={busy} decision={decision} portone={portone} />
          <HoldList detail={payouts.detail} />
          <KycNotices detail={payouts.detail} />
          <ReceivablePanel receivables={receivables} role={chosen} onAction={receivable.openReceivable} />
        </aside>
      </div>

      {request.requestOpen ? <BatchRequestDialog request={request} busy={busy} /> : null}
      {decision.rejectOpen ? <BatchRejectDialog decision={decision} busy={busy} /> : null}
      {portone.portoneOpen ? <PortoneExecutionDialog portone={portone} selectedBatch={payouts.selectedBatch} busy={busy} /> : null}
      {receivableDialog ? (
        <ReceivableActionDialog
          action={receivableDialog.action}
          row={receivableDialog.row}
          form={receivableDialog.form}
          error={receivableDialog.error}
          busy={receivableDialog.busy}
          onClose={receivable.closeReceivable}
          onReauth={receivable.confirmReceivable}
          onFormChange={receivable.changeForm}
        />
      ) : null}

      <ReauthDialog
        open={receivable.receivableReauthOpen}
        act="APPROVAL"
        description="미수금 보증 충당·청구·회수·손실은 되돌릴 수 없거나 돈이 움직입니다. 비밀번호와 인증 앱의 6자리 코드를 넣고, 이어서 뜨는 패스키 창에서 확인해 주세요."
        onClose={receivable.closeReauth}
        onDone={(token) => void receivable.runReceivable(token)}
      />
      <ReauthDialog
        open={decision.reauthOpen}
        act="APPROVAL"
        description="지급 묶음을 승인하면 결제사에 지급을 요청합니다. 지급한 돈은 결제사가 되돌려 주지 않습니다. 비밀번호와 인증 앱의 6자리 코드를 넣고, 이어서 뜨는 패스키 창에서 확인해 주세요."
        onClose={decision.closeReauth}
        onDone={(token) => void decision.approveBatch(token)}
      />
    </ReadOnlyScope>
  );
}
