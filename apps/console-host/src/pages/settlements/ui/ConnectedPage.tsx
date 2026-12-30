// SCR-049 정산 지급 연결 화면(BAT-630 LCH-110, d5 §7.10, settlement §9).
// 지급일 탭은 GET /v1/ops/payout-batches, 상세는 GET /v1/ops/payout-batches/{batchId},
// 승인·반려는 승인 업무 경로, 확인 요청·포트원 실행 기록은 지급 묶음 경로를 부른다.
// viewer는 읽기만, operator는 확인 요청·실행 기록, commander는 재인증 뒤 승인·반려만 한다. CS 두 역할은 쓰지 않는다.
// 이 파일은 읽기와 배치만 한다. 쓰기 하나마다 model/use-*.ts가 창의 상태와 전송을 갖고, 알림과 '보내는 중'은 use-payout-desk가 나눠 준다.
import { useQuery } from '@tanstack/react-query';
import { ReauthDialog } from '@/features/admin-reauth/ReauthDialog';
import { BigScreenNote, NoAccess, ReadOnlyScope } from '@/features/screen-access';
import { useChosenRole } from '@/features/preview-host';
import { opsApiAvailable } from '@/shared/api';
import { failureOf } from '@/shared/api/ops-read';
import { ScreenGuide } from '@/shared/ui/ScreenGuide';
import { useLayout } from '@/shared/lib/layout';
import { batchAlert } from '../model/batch-state';
import { payoutDaysQuery } from '../model/payout-queries';
import { problemText } from '../model/payout-problem';
import { canApprove, canRead, canRecordExecution, canRequest } from '../model/settlement-payout';
import { useBatchDecision } from '../model/use-batch-decision';
import { useBatchRequest } from '../model/use-batch-request';
import { usePayoutDesk } from '../model/use-payout-desk';
import { usePayoutRead } from '../model/use-payout-read';
import { usePayoutSelection } from '../model/use-payout-selection';
import { usePortoneExecution } from '../model/use-portone-execution';
import { useReceivableAction } from '../model/use-receivable-action';
import { useReceivablesRead } from '../model/use-receivables-read';
import { useStatementsRead } from '../model/use-statements-read';
import { BatchDetailPanel } from './BatchDetailPanel';
import { BatchList } from './BatchList';
import { BatchRejectDialog } from './BatchRejectDialog';
import { BatchRequestDialog } from './BatchRequestDialog';
import { CsGuide } from './CsGuide';
import { HoldList } from './HoldList';
import { KycNotices } from './KycNotices';
import { PayoutDateTabs } from './PayoutDateTabs';
import { PgBalancePanel } from './PgBalancePanel';
import { PortoneExecutionDialog } from './PortoneExecutionDialog';
import { ReceivableActionDialog } from './ReceivableActionDialog';
import { ReceivablePanel } from './ReceivablePanel';
import { SettlementCaseCounts } from './SettlementCaseCounts';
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
  const isPhone = useLayout() === 'phone';
  const payouts = usePayoutRead({ payoutDate, selected, canAsk });
  const { data: days } = useQuery({ ...payoutDaysQuery, enabled: canAsk });
  const statements = useStatementsRead({ payoutDate, canAsk });
  const receivables = useReceivablesRead({ canAsk, setNotice: desk.setNotice });
  const failure = payouts.error ?? receivables.error ?? payouts.approvalsError;
  const isForbidden = failure !== null && failureOf(failure).status === 403;
  const { isLoading } = payouts;
  const isReady = !isLoading && failure === null;
  const alerts = payouts.batches.flatMap((b) => batchAlert(b) ?? []);

  const request = useBatchRequest({ desk, payoutDate, write });
  const decision = useBatchDecision({ desk, selectedApproval: payouts.selectedApproval, approve });
  const portone = usePortoneExecution({ desk, selectedBatch: payouts.selectedBatch, write });
  const receivable = useReceivableAction(desk);
  const { receivableDialog } = receivable;

  if (chosen && !read) return <CsGuide />;
  if (!opsApiAvailable()) return <section className="widget" role="alert"><div className="widget-body t-sm">관제 서버 주소가 설정되지 않아 정산 지급을 불러올 수 없습니다.</div></section>;
  if (isForbidden) return <NoAccess title={TITLE} role={chosen ?? 'viewer'} who="열람자·운영자·총괄 책임자" />;

  return (
    <ReadOnlyScope on={!!chosen && !write && !approve} role={chosen ?? 'viewer'} who="운영자·총괄 책임자">
      <div className="col" style={{ gap: 16 }}>
      <div className="page-head">
        <div className="col page-head-text" style={{ gap: 4 }}>
          <h1>{TITLE}</h1>
          <p className="t-sm muted">티켓과 굿즈를 판 돈을 파트너사 통장으로 보내기 전에 확인하고 승인하는 곳입니다. 지급일 전 영업일 15:00까지 승인해야 그날 지급됩니다.</p>
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          <label className="t-sm muted" htmlFor="payout-date">지급일</label>
          <input id="payout-date" className="input input-sm" type="date" style={{ width: 'auto' }} value={payoutDate} onChange={(e) => (e.target.value ? changeDate(e.target.value) : undefined)} />
          <button className="btn btn-outline" type="button" onClick={() => void load()} disabled={busy}>
            <i className="ic ic-refresh" aria-hidden="true" /> 새로 고침
          </button>
          {isPhone ? null : (
            <button className="btn btn-primary" type="button" onClick={request.openRequest} disabled={!canRequest(chosen)} aria-describedby="request-why">
              확인 요청
            </button>
          )}
        </div>
      </div>
      {isPhone ? <BigScreenNote what="지급 묶음 확인 요청과 승인" /> : <p className="hint" id="request-why">확인 요청과 실행 기록은 운영자가 합니다. 승인은 총괄 책임자가 재인증 뒤 합니다.</p>}

      <ScreenGuide
        title="정산 지급은 언제, 어떻게 하나요?"
        intro="팬이 결제한 돈은 결제사가 맡고 있습니다. 공연이 끝나면 수수료와 환불을 뺀 금액을 파트너사에 보내는데, 보낸 돈은 되돌리기 어려워 두 사람이 확인합니다."
        steps={[
          { title: '정산서', text: '공연이 끝나면 시스템이 파트너사마다 판매액, 환불, 수수료를 셈해 정산서를 만들고 파트너에게 알립니다. 파트너는 2영업일 안에 이의를 낼 수 있습니다.' },
          { title: '지급 묶음', text: '같은 날 같은 결제사로 보낼 정산서를 하나로 묶습니다. 지급일 전 영업일 09:00에 만들어집니다. 지급이 없는 날에는 묶음도 없습니다.' },
          { title: '확인 요청', text: '운영자가 금액과 보류된 정산서를 살펴보고 승인을 요청합니다.' },
          { title: '승인', text: '총괄 책임자가 15:00까지 승인합니다. 놓치면 다음 영업일로 밀립니다.' },
          { title: '지급', text: '토스페이먼츠는 승인하면 자동으로 보냅니다. 포트원은 운영자가 포트원 화면에서 직접 보내고 그 번호를 여기에 적습니다.' },
          { title: '미수금', text: '지급한 뒤에 환불이 생기면 파트너에게 돌려받을 돈이 됩니다. 다음 정산에서 먼저 뺍니다.' },
        ]}
      />
      {notice ? (
        <div className={`banner desk-notice ${notice.tone === 'ok' ? 'banner-info' : 'banner-danger'}`} role={notice.tone === 'ok' ? 'status' : 'alert'}>
          <div className="banner-body">{notice.text}</div>
          <button className="btn btn-ghost btn-sm" type="button" onClick={() => desk.setNotice(null)}>알림 닫기</button>
        </div>
      ) : null}
      {isLoading ? <p className="t-sm muted" role="status">정산 지급을 불러오는 중…</p> : null}
      {failure ? (
        <div className="banner banner-danger" role="alert">
          <div className="banner-body">정산 지급을 불러오지 못했습니다. {problemText(failure)}</div>
          <button className="btn btn-outline btn-sm" type="button" onClick={() => void load()}>다시 시도</button>
        </div>
      ) : null}

      <PayoutDateTabs payoutDate={payoutDate} days={days} onChange={changeDate} />
      {alerts.map((a) => (
        <div key={a.batchId} className={`banner banner-${a.tone}`} role="status">
          <div className="banner-body"><span className="banner-title">{a.title}</span>{a.text}</div>
        </div>
      ))}
      <SettlementCaseCounts canAsk={canAsk} canHandle={write || approve} />
      <PgBalancePanel batches={payouts.batches} />

      <div className="grid-12" style={{ rowGap: 16, alignItems: 'start' }}>
        <section className="span-8 col" style={{ gap: 16 }}>
          <BatchList payouts={payouts} payoutDate={payoutDate} isReady={isReady} onSelect={selectBatch} />
        </section>

        <aside className="span-4 col" style={{ gap: 16 }}>
          <BatchDetailPanel payouts={payouts} approve={approve} write={write} busy={busy} isPhone={isPhone} decision={decision} portone={portone} />
          <HoldList detail={payouts.detail} hasBatch={payouts.batchId !== null} />
          <KycNotices detail={payouts.detail} />
        </aside>

        <div className="span-12 col" style={{ gap: 16 }}>
          <StatementTable read={statements} payoutDate={payoutDate} />
          <ReceivablePanel receivables={receivables} role={chosen} onAction={receivable.openReceivable} />
        </div>
      </div>

      {request.requestOpen ? <BatchRequestDialog request={request} payoutDate={payoutDate} busy={busy} /> : null}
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
      </div>
    </ReadOnlyScope>
  );
}
