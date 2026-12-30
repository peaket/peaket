// SCR-032 법정 조치 연결 화면(/compliance?tab=, d5 §7.5, F-03-7).
// - 통보·자료 요청·보안 사고·접속기록 점검을 계약(openapi /v1/ops/compliance/**)대로 읽고 쓴다.
// - 칸 가림은 응답 `view`를 따르고(ASVS 8.1.2), 볼 수 없는 탭은 부르지 않는다. 역할은 서버 세션에서 읽는다.
// - 주소에는 tab만 싣는다(ASVS 14.2.1). 사유·대상자·해시는 본문으로만 보낸다.
// 이 파일은 읽기와 배치만 한다. 보내는 일은 건 종류마다 model/*-actions.ts와 use-registration이, 실패와 다시 읽기는 use-compliance-desk가 맡는다.
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { ReauthDialog } from '@/features/admin-reauth/ReauthDialog';
import { EventField } from '@/features/event-picker';
import { RetentionHoldPanel } from '@/features/retention-hold';
import { BigScreenNote } from '@/features/screen-access';
import { opsApiAvailable } from '@/shared/api';
import { useOpsSession } from '@/shared/api/session-query';
import { isDemoBuild } from '@/shared/lib/demo-build';
import { useLayout } from '@/shared/lib/layout';
import { ScreenGuide } from '@/shared/ui/ScreenGuide';
import { accessReviewActionsOf } from '../model/access-review-actions';
import { ruleLabel } from '../model/access-summary';
import { actionAvailability, canReadTab, complianceProblemMessage, openedTab, tabHref, TABS, visibleTabs, type ComplianceTab } from '../model/compliance';
import { closureConfirmation, type Confirmation, determinationConfirmation, rejectConfirmation, reviewCompletionConfirmation, takedownConfirmation, withdrawConfirmation } from '../model/confirmations';
import { incidentActionsOf } from '../model/incident-actions';
import { obj, text } from '../model/raw-values';
import { useComplianceDesk, type ComplianceDesk } from '../model/use-compliance-desk';
import { type ComplianceRead, useComplianceRead } from '../model/use-compliance-read';
import { useDataRequestActions } from '../model/use-data-request-actions';
import { useDocumentDownload } from '../model/use-document-download';
import { useFindingEvidence } from '../model/use-finding-evidence';
import { useNoticeActions } from '../model/use-notice-actions';
import { useNow } from '../model/use-now';
import { useRegistration } from '../model/use-registration';
import { ComplianceList } from './ComplianceList';
import { ConfirmDialog } from './ConfirmDialog';
import { AccessReviewPanel } from './connected/AccessReviewPanel';
import { AccessReviewSummary } from './connected/AccessReviewSummary';
import { DataRequestPanel } from './connected/DataRequestPanel';
import { IncidentPanel } from './connected/IncidentPanel';
import { NoticePanel } from './connected/NoticePanel';
import { ProvisionStatistics } from './connected/ProvisionStatistics';
import { RegisterDialog } from './RegisterDialog';

const ROLES = ['viewer', 'operator', 'commander', 'cs_agent', 'cs_lead'];
const REAUTH_DESCRIPTION = '추출 요청과 승인은 비밀번호·인증 앱 코드에 더해 등록한 패스키로 다시 확인합니다. 인증한 결과는 이 요청 하나에만 씁니다.';
/** 볼 수 없는 탭의 주소로 들어왔을 때의 까닭 */
const TAB_DENIED: Readonly<Record<ComplianceTab, string>> = {
  requests: '통보·자료 요청은 운영자·총괄 책임자와 CS만 봅니다.',
  incidents: '보안 사고를 볼 권한이 없습니다.',
  'access-reviews': '접속기록 점검은 총괄 책임자만 볼 수 있습니다.',
  holds: '보전 표시는 운영자·총괄 책임자와 CS만 봅니다.',
};

/** 세션을 읽기 전에는 null. 모르는 역할은 가장 좁은 viewer로 본다 */
function useSignedRole(): { role: string | null; myAccountId: string | undefined } {
  const { result: session } = useOpsSession();
  if (session === null) return { role: null, myAccountId: undefined };
  const signed = session.kind === 'session' ? session.session : null;
  return { role: signed && ROLES.includes(signed.role) ? signed.role : 'viewer', myAccountId: signed?.adminAccountId || undefined };
}

/** 응답이 요약만 줬는가. 상세가 없으면 모른다 */
function viewOf(detail: Record<string, unknown> | null): 'FULL' | 'SUMMARY' | 'UNKNOWN' {
  if (!detail) return 'UNKNOWN';
  return detail.view === 'SUMMARY' ? 'SUMMARY' : 'FULL';
}

interface HoldTarget {
  kind: 'NOTICE' | 'DATA_REQUEST';
  id: string;
}

/** 보전 표시를 걸 수 있는 건(통보·자료 요청) */
function holdTargetOf({ noticeDetail, dataDetail }: ComplianceRead): HoldTarget | null {
  if (noticeDetail) return { kind: 'NOTICE', id: text(noticeDetail.noticeId) };
  if (dataDetail) return { kind: 'DATA_REQUEST', id: text(dataDetail.requestId) };
  return null;
}

/** 조회마다 접속기록이 남아 누를 때만 펼친다. 다른 건을 고르면 key로 새로 열려 접힌다 */
function HoldSection({ target }: { target: HoldTarget }) {
  const [isOpen, setOpen] = useState(false);
  if (isOpen) return <RetentionHoldPanel reauthDialog={ReauthDialog} target={target} />;
  return (
    <div>
      <button className="btn btn-outline btn-sm" type="button" onClick={() => setOpen(true)}>
        보전 표시 보기
      </button>
    </div>
  );
}

function DeskNotice({ notice, onClose }: { notice: NonNullable<ComplianceDesk['notice']>; onClose(): void }) {
  const isOk = notice.tone === 'ok';
  return (
    <div className={`banner desk-notice ${isOk ? 'banner-info' : 'banner-danger'}`} role={isOk ? 'status' : 'alert'}>
      <div className="banner-body">{notice.text}</div>
      <button className="btn btn-ghost btn-sm" type="button" onClick={onClose}>
        알림 닫기
      </button>
    </div>
  );
}

/** 상세를 아직 그릴 수 없을 때의 까닭 */
function DetailStatus({ read, onRetry }: { read: ComplianceRead; onRetry(): void }) {
  const { detailRead, selectedId } = read;
  if (selectedId === null) return <p className="t-sm muted">목록에서 건을 고르세요.</p>;
  if (detailRead?.isError) {
    return (
      <div className="state" role="alert">
        <p className="t-sm">상세를 불러오지 못했습니다. {complianceProblemMessage(obj(detailRead.error))}</p>
        <button className="btn btn-outline btn-sm" type="button" onClick={onRetry}>
          다시 시도
        </button>
      </div>
    );
  }
  return (
    <p className="t-sm muted" role="status">
      상세를 불러오는 중…
    </p>
  );
}

export function ConnectedPage() {
  const layout = useLayout();
  const [sp] = useSearchParams();
  const navigate = useNavigate();
  const { role, myAccountId } = useSignedRole();
  const nowMs = useNow();
  const tab = openedTab(sp.get('tab'), role ?? 'viewer');
  const isDenied = role !== null && !canReadTab(tab, role);
  const isWriter = role === 'operator' || role === 'commander';
  const isDesktop = layout === 'desktop';
  const isPhone = layout === 'phone';
  // 데모 빌드 값(PEAKET_CONSOLE_DEMO=1 → __CONSOLE_DEMO__)에서만 받는다. 서버는 데모 모드 ops-svc만 본인 종결을 받으므로 어긋나면 막는 쪽이 이긴다(C-T60)
  const demo = isDemoBuild();

  const read = useComplianceRead({ tab, role });
  const { detail, noticeDetail, dataDetail, listError, selectedId } = read;
  const { evidence, toggleEvidence, foldAll } = useFindingEvidence(role);
  const availability = actionAvailability({ role: role ?? 'viewer', tab, layout, view: viewOf(detail), detail, demo });

  const desk = useComplianceDesk({ canWrite: isWriter && !isPhone, onReload: foldAll });
  const { busy, notice, setNotice, loadList, loadDetail } = desk;
  const noticeActions = useNoticeActions({ desk, role, regenerateReport: availability.regenerateReport });
  const dataRequestActions = useDataRequestActions(desk);
  const incidentActions = incidentActionsOf(desk);
  const accessReviewActions = accessReviewActionsOf(desk);
  const registration = useRegistration({ tab, desk });
  const { downloadingId, download } = useDocumentDownload(desk);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const ask = (next: Confirmation) => {
    setNotice(null);
    setConfirmation(next);
  };
  const problem = notice?.tone === 'bad' ? notice.text : null;
  const isDialogOpen = registration.opened !== null || confirmation !== null;
  const holdTarget = holdTargetOf(read);
  const panel = { role: role ?? 'viewer', layout, nowMs, busy, downloadingId, onDownload: (doc: Parameters<typeof download>[0]) => void download(doc) };

  if (!opsApiAvailable()) {
    return (
      <section className="widget" role="alert">
        <div className="widget-body t-sm">관제 서버 주소가 설정되지 않아 법정 조치를 부를 수 없습니다. 콘솔을 배포한 담당자에게 알려 주세요.</div>
      </section>
    );
  }

  const canRegister = isWriter && (tab === 'requests' || tab === 'incidents');
  const registerLabel = tab === 'incidents' ? '보안 사고 등록' : '통보·자료 요청 등록';
  const isTabReady = role !== null && !isDenied;
  // 좁은 화면은 목록을 먼저 보이고, 고르면 상세로 바꾼다(d5 §3.9)
  const isListShown = isDesktop || selectedId === null;
  const isDetailShown = isDesktop || selectedId !== null;

  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="page-head">
        <div className="col page-head-text" style={{ gap: 4 }}>
          <h1>법정 조치</h1>
          <p className="t-sm muted">기관 통보와 자료 요청, 보안 사고, 접속기록 점검을 법정 기한 안에 처리합니다.</p>
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          {isTabReady && tab !== 'holds' ? (
            <button className="btn btn-outline" type="button" onClick={() => void loadList()}>
              <i className="ic ic-refresh" aria-hidden="true" /> 새로 고침
            </button>
          ) : null}
          {canRegister && !isPhone ? (
            <button className="btn btn-primary" type="button" disabled={busy} onClick={registration.open}>
              <i className="ic ic-plus" aria-hidden="true" /> {registerLabel}
            </button>
          ) : null}
        </div>
      </div>
      <ScreenGuide
        title="탭마다 무엇을 하나요?"
        intro="기관이 공문으로 요청한 일과 법으로 정한 신고를 기한 안에 처리하고 기록하는 곳입니다. 공문은 저절로 들어오지 않으므로 받은 사람이 직접 등록합니다."
        steps={[
          { title: '통보', text: '신고기관이나 경찰이 불법 게시물을 가려 달라고 한 것입니다. 공문을 등록하고 [노출 차단]을 누르면 그 게시물이 팬에게 보이지 않고, 조치 결과서가 만들어집니다. 철회되면 다시 보입니다.' },
          { title: '자료 요청', text: '수사기관이 예매 내역이나 접속기록을 달라고 한 것입니다. 등록 → 추출 요청 → 다른 총괄 책임자의 승인 → 자료 만들기 순서이고, 기관에 전달하는 일은 사람이 직접 한 뒤 전달했다고 기록합니다.' },
          { title: '보안 사고', text: '개인정보 유출이나 큰 장애를 등록하면 법으로 정한 신고 기한을 셉니다. 신고와 통지는 사람이 하고 여기에 기록합니다.' },
          { title: '접속기록 점검', text: '직원이 개인정보를 지나치게 많이 봤는지 하루 한 번 찾아 줍니다. 총괄 책임자가 까닭을 확인하고 끝냅니다.' },
          { title: '보전 표시', text: '분쟁이나 수사 중인 기록을 보관 기한이 지나도 지우지 않게 붙이는 표시입니다. 영구 보관이 아니라, 두 사람이 표시를 풀면 기한이 지난 기록은 다음 정리 때 지워집니다. 1년마다 아직 필요한지 알립니다.' },
        ]}
      />

      {role === null ? null : (
        <div className="tabs" role="tablist" aria-label="법정 조치 탭">
          {visibleTabs(role).map(({ key, label }) => (
            <button key={key} type="button" role="tab" aria-selected={tab === key} className="tab" onClick={() => navigate(tabHref(key))}>
              {label}
            </button>
          ))}
        </div>
      )}
      {canRegister && isPhone && isListShown ? <BigScreenNote what={registerLabel} /> : null}

      {notice && !(problem && isDialogOpen) ? <DeskNotice notice={notice} onClose={() => setNotice(null)} /> : null}
      {listError ? (
        <div className="banner banner-danger" role="alert">
          <div className="banner-body">목록을 불러오지 못했습니다. {complianceProblemMessage(obj(listError))}</div>
          <button className="btn btn-outline btn-sm" type="button" onClick={() => void loadList()}>
            다시 시도
          </button>
        </div>
      ) : null}
      {role === null ? (
        <p className="t-sm muted" role="status">
          목록을 불러오는 중…
        </p>
      ) : null}
      {isDenied ? (
        <section className="widget">
          <div className="state">
            <p className="t-md">{TAB_DENIED[tab]}</p>
            <p className="t-sm muted">위에서 볼 수 있는 탭({visibleTabs(role).map((t) => t.label).join(', ')})을 골라 주세요.</p>
          </div>
        </section>
      ) : null}

      {isTabReady && tab === 'requests' && isWriter ? <ProvisionStatistics nowMs={nowMs} /> : null}

      {isTabReady && tab === 'holds' ? (
        <section className="widget">
          <div className="widget-body">
            <RetentionHoldPanel reauthDialog={ReauthDialog} eventField={EventField} title="끝나지 않은 보전 표시" />
          </div>
        </section>
      ) : null}

      {isTabReady && tab !== 'holds' ? (
        <div className="grid-12" style={{ rowGap: 16, alignItems: 'start' }}>
          {isListShown ? (
            <div className={isDesktop ? 'span-4' : 'span-12'}>
              <ComplianceList
                tab={tab}
                read={read}
                nowMs={nowMs}
                onSelect={(id) => {
                  read.select(id);
                  setNotice(null);
                  foldAll();
                }}
              />
            </div>
          ) : null}
          {isDetailShown ? (
            <div className={`${isDesktop ? 'span-8' : 'span-12'} col`} style={{ gap: 16 }}>
              {isDesktop ? null : (
                <div>
                  <button className="btn btn-text" type="button" onClick={read.unselect}>
                    <i className="ic ic-chevron-left" aria-hidden="true" /> {TABS.find((t) => t.key === tab)?.label} 목록
                  </button>
                </div>
              )}
              {/* 점검 보고 요약(F-03-9, C-T60)은 상세 칸 위 따로 둔다. 상세 칸의 머리 배지(데모 환경 등)와 겹치지 않게 상세 밖이다 */}
              {tab === 'access-reviews' && detail ? <AccessReviewSummary load={read.summary} /> : null}
              <section className="widget" aria-labelledby="comp-detail-h">
                <div className="widget-head">
                  <h2 className="t-sm fw-b" id="comp-detail-h">
                    상세
                  </h2>
                  {detail?.view === 'SUMMARY' ? <span className="badge">요약</span> : null}
                  {/* 상세는 읽을 때마다 열람 기록이 남아 목록 새로 고침과 따로 둔다 */}
                  {read.detailRead && detail ? (
                    <button className="btn btn-ghost btn-sm actions" type="button" disabled={busy || read.detailRead.isFetching} onClick={() => void loadDetail()}>
                      상세 다시 읽기
                    </button>
                  ) : null}
                </div>
                <div className="widget-body" style={{ padding: 16, gap: 16 }}>
                  {detail ? null : <DetailStatus read={read} onRetry={() => void loadDetail()} />}
                  {noticeDetail ? (
                    <NoticePanel
                      {...panel}
                      key={selectedId}
                      notice={noticeDetail}
                      onTakedown={() => ask(takedownConfirmation(text(noticeDetail.agencyName), reviewCountOf(noticeDetail), (reason) => noticeActions.takeDown(noticeDetail, reason)))}
                      onWithdraw={() => ask(withdrawConfirmation(text(noticeDetail.agencyName), reviewCountOf(noticeDetail), (reason) => noticeActions.withdraw(noticeDetail, reason)))}
                      onUpload={(file) => noticeActions.uploadLetter(noticeDetail, file)}
                      onRegenerateReport={() => noticeActions.regenerate(noticeDetail)}
                    />
                  ) : null}
                  {dataDetail ? (
                    <DataRequestPanel
                      {...panel}
                      key={selectedId}
                      request={dataDetail}
                      onUpload={(kind, file) => dataRequestActions.uploadOriginal(dataDetail, kind, file)}
                      onExtract={(scope) => dataRequestActions.askExtraction(dataDetail, scope)}
                      onApprove={(fileSource) => dataRequestActions.askApproval(dataDetail, fileSource)}
                      onReject={(outcome) => ask(rejectConfirmation(outcome, (reason) => dataRequestActions.reject(dataDetail, outcome, reason)))}
                      onSubmit={(draft) => dataRequestActions.recordSubmission(dataDetail, draft)}
                      onDisposalDemand={(note) => dataRequestActions.demandDisposal(dataDetail, note)}
                    />
                  ) : null}
                  {holdTarget ? <HoldSection key={holdTarget.id} target={holdTarget} /> : null}
                  {tab === 'incidents' && detail ? (
                    <IncidentPanel
                      {...panel}
                      key={selectedId}
                      incident={detail}
                      onDetermine={(outcome, reason) => {
                        const issue = incidentActions.determinationIssue(outcome, reason);
                        if (issue) desk.refuse(issue);
                        else ask(determinationConfirmation(outcome, reason, () => incidentActions.determine(detail, outcome, reason)));
                      }}
                      onFile={(draft) => incidentActions.file(detail, draft)}
                      onClose={() => ask(closureConfirmation(() => incidentActions.close(detail)))}
                    />
                  ) : null}
                  {tab === 'access-reviews' && detail ? (
                    <AccessReviewPanel
                      {...panel}
                      key={selectedId}
                      demo={demo}
                      review={detail}
                      findings={read.findings}
                      myAccountId={myAccountId}
                      evidence={evidence}
                      onEvidence={toggleEvidence}
                      onComplete={() => ask(reviewCompletionConfirmation(text(detail.period), read.findings.filter((f) => !text(f.closedAt)).length, () => accessReviewActions.complete(detail)))}
                      onResolve={accessReviewActions.resolve}
                      onRegisterIncident={(finding, reason) => {
                        if (reason.trim() === '') desk.refuse('확인한 사유(소명)를 적어 주세요. 등록한 뒤 이 사유로 이상 건을 종결합니다');
                        else registration.openIncidentFrom({ findingId: text(finding.findingId), reason, summary: `접속기록 점검(${text(detail.period)})에서 찾은 이상 건: ${ruleLabel(text(finding.rule))}` });
                      }}
                    />
                  ) : null}
                </div>
              </section>
            </div>
          ) : null}
        </div>
      ) : null}

      {registration.opened ? <RegisterDialog registration={registration} busy={busy} problem={problem} /> : null}
      {confirmation ? (
        <ConfirmDialog
          key={confirmation.title}
          confirmation={confirmation}
          busy={busy}
          problem={problem}
          onClose={() => {
            setConfirmation(null);
            // 됐다는 알림은 남기고, 창 안에 보이던 실패만 함께 치운다
            setNotice((prev) => (prev?.tone === 'bad' ? null : prev));
          }}
        />
      ) : null}
      <ReauthDialog
        open={dataRequestActions.isReauthOpen}
        act="AUTHORITY_DATA"
        title="수사기관 자료 재인증"
        // 인증은 됐는데 요청이 거절되면 이 창이 남는다. 뒤의 알림은 가려지므로 까닭을 창 안에도 적는다
        description={problem ? `${problem} ${REAUTH_DESCRIPTION}` : REAUTH_DESCRIPTION}
        onDone={dataRequestActions.sendWithToken}
        onClose={dataRequestActions.closeReauth}
      />
    </div>
  );
}

const reviewCountOf = (notice: Record<string, unknown>): number => (Array.isArray(notice.reviewIds) ? notice.reviewIds.length : 0);
