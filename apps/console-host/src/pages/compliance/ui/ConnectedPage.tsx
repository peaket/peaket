// SCR-032 법정 조치 연결 화면(/compliance?tab=, d5 §7.5, F-03-7).
// - 통보·자료 요청·보안 사고·접속기록 점검을 계약(openapi /v1/ops/compliance/**)대로 읽고 쓴다.
//   서버 `compliance` 모듈은 아직 없어(계획 '감독에게' 1) 실제 응답은 대역으로만 확인했다.
// - 칸 가림은 응답 `view`를 따르고(ASVS 8.1.2), viewer는 통보·자료 요청을 부르지 않는다. 역할은 서버 세션에서 읽는다.
// - 주소에는 tab만 싣는다(ASVS 14.2.1). 사유·대상자·해시는 본문으로만 보낸다.
// 이 파일은 읽기와 배치만 한다. 보내는 일은 건 종류마다 model/*-actions.ts와 use-registration이, 실패와 다시 읽기는 use-compliance-desk가 맡는다.
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams, useNavigate } from 'react-router';
import { ReauthDialog } from '@/features/admin-reauth/ReauthDialog';
import { RetentionHoldPanel } from '@/features/retention-hold';
import { opsApiAvailable } from '@/shared/api';
import { useOpsSession } from '@/shared/api/session-query';
import { isDemoBuild } from '@/shared/lib/demo-build';
import { useLayout } from '@/shared/lib/layout';
import { accessReviewActionsOf } from '../model/access-review-actions';
import { actionAvailability, complianceProblemMessage, tabFromParam, tabHref, TABS, type ComplianceTab } from '../model/compliance';
import { incidentActionsOf } from '../model/incident-actions';
import { obj, text } from '../model/raw-values';
import { useComplianceDesk } from '../model/use-compliance-desk';
import { type ComplianceRead, useComplianceRead } from '../model/use-compliance-read';
import { useDataRequestActions } from '../model/use-data-request-actions';
import { useFindingEvidence } from '../model/use-finding-evidence';
import { useNoticeActions } from '../model/use-notice-actions';
import { useRegistration } from '../model/use-registration';
import { ComplianceList } from './ComplianceList';
import { AccessReviewPanel } from './connected/AccessReviewPanel';
import { AccessReviewSummary } from './connected/AccessReviewSummary';
import { DataRequestPanel } from './connected/DataRequestPanel';
import { IncidentPanel } from './connected/IncidentPanel';
import { NoticePanel } from './connected/NoticePanel';
import { RegisterDialog } from './RegisterDialog';

const ROLES = ['viewer', 'operator', 'commander', 'cs_agent', 'cs_lead'];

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

function HoldSection({ target, isOpen, onOpen }: { target: HoldTarget; isOpen: boolean; onOpen(): void }) {
  if (isOpen) return <RetentionHoldPanel reauthDialog={ReauthDialog} key={target.id} target={target} />;
  return (
    <button className="btn btn-outline btn-sm" type="button" onClick={onOpen}>
      보전 표시 보기
    </button>
  );
}

/** 상세를 아직 그릴 수 없을 때의 까닭 */
function detailStatus({ detailRead }: ComplianceRead): string {
  if (detailRead?.isPending) return '상세를 불러오는 중…';
  if (detailRead?.isError) return '상세를 불러오지 못했습니다.';
  return '왼쪽 목록에서 건을 고르세요.';
}

export function ConnectedPage() {
  const layout = useLayout();
  const [sp] = useSearchParams();
  const navigate = useNavigate();
  const tab: ComplianceTab = tabFromParam(sp.get('tab'));
  const { role, myAccountId } = useSignedRole();
  const canWrite = (role === 'operator' || role === 'commander') && layout !== 'phone';
  // 데모 빌드 값(PEAKET_CONSOLE_DEMO=1 → __CONSOLE_DEMO__)에서만 받는다. 서버는 데모 모드 ops-svc만 본인 종결을 받으므로 어긋나면 막는 쪽이 이긴다(C-T60)
  const demo = isDemoBuild();

  const read = useComplianceRead({ tab, role });
  const { detail, noticeDetail, dataDetail, listError } = read;
  const { evidence, toggleEvidence, foldAll } = useFindingEvidence(role);
  const availability = useMemo(() => actionAvailability({ role: role ?? 'viewer', tab, layout, view: viewOf(detail), detail, demo }), [role, tab, layout, detail, demo]);

  const desk = useComplianceDesk({ canWrite, onReload: foldAll });
  const { busy, notice, setNotice } = desk;
  const noticeActions = useNoticeActions({ desk, role, regenerateReport: availability.regenerateReport });
  const dataRequestActions = useDataRequestActions(desk);
  const incidentActions = incidentActionsOf(desk);
  const accessReviewActions = accessReviewActionsOf(desk);
  const registration = useRegistration({ tab, desk });
  /** 보전 표시를 펼친 기록. 조회마다 접속기록이 남아 누를 때만 읽는다 */
  const [holdOpenFor, setHoldOpenFor] = useState<string | null>(null);
  const holdTarget = holdTargetOf(read);
  const nowMs = Date.now();

  const detailError = read.detailRead?.error ?? null;
  useEffect(() => {
    if (detailError) setNotice({ tone: 'bad', text: complianceProblemMessage(obj(detailError)) });
  }, [detailError, setNotice]);

  if (!opsApiAvailable()) {
    return (
      <section className="widget" role="alert">
        <div className="widget-body t-sm">관제 API 주소가 설정되지 않아 법정 조치를 부를 수 없습니다.</div>
      </section>
    );
  }

  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="page-head">
        <div className="col" style={{ gap: 4 }}>
          <h1>법정 조치</h1>
          <p className="t-sm muted">통보·자료 요청·보안 사고·접속기록 점검을 처리합니다. 조회만 하는 역할은 건 요약만 봅니다.</p>
        </div>
        <button className="btn btn-outline" type="button" onClick={() => void desk.loadList()}>
          <i className="ic ic-refresh" aria-hidden="true" /> 새로 고침
        </button>
      </div>

      <div className="row wrap" role="tablist" aria-label="법정 조치 탭">
        {TABS.map((t) => (
          <a key={t.key} href={tabHref(t.key)} role="tab" aria-selected={tab === t.key} className={tab === t.key ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm'} onClick={(e) => { e.preventDefault(); navigate(tabHref(t.key)); }}>
            {t.label}
          </a>
        ))}
      </div>

      {notice ? (
        <div className={`banner ${notice.tone === 'ok' ? 'banner-info' : 'banner-danger'}`} role={notice.tone === 'bad' ? 'alert' : 'status'}>
          <div className="banner-body">{notice.text}</div>
        </div>
      ) : null}
      {listError ? <div className="banner banner-danger" role="alert"><div className="banner-body">{complianceProblemMessage(obj(listError))}</div></div> : null}
      {tab === 'requests' && role === 'viewer' ? <div className="banner banner-warning" role="note"><div className="banner-body">viewer는 통보·자료 요청을 볼 수 없습니다(보안 사고만 요약으로 봅니다).</div></div> : null}
      {tab === 'access-reviews' && role !== null && role !== 'commander' ? <div className="banner banner-warning" role="note"><div className="banner-body">접속기록 점검은 commander만 볼 수 있습니다.</div></div> : null}

      {tab === 'holds' ? (
        <section className="widget">
          <div className="widget-body">{role === 'viewer' ? <p className="t-sm">viewer는 보전 표시를 볼 수 없습니다.</p> : <RetentionHoldPanel reauthDialog={ReauthDialog} title="끝나지 않은 보전 표시" />}</div>
        </section>
      ) : (
        <div className="grid-12" style={{ rowGap: 16, alignItems: 'start' }}>
          <ComplianceList
            tab={tab}
            read={read}
            canWrite={canWrite}
            onSelect={(id) => {
              read.select(id);
              foldAll();
            }}
            onRegister={registration.open}
          />

          <div className="span-8 col" style={{ gap: 16 }}>
            {/* 점검 보고 요약(F-03-9, C-T60)은 상세 칸 위 따로 둔다. 상세 칸의 머리 배지(데모 환경 등)와 겹치지 않게 상세 밖이다 */}
            {tab === 'access-reviews' && detail ? <AccessReviewSummary load={read.summary} /> : null}
            <section className="widget" aria-labelledby="comp-detail-h">
              <div className="widget-head">
                <h2 className="t-sm fw-b" id="comp-detail-h">상세</h2>
                {detail && detail.view === 'SUMMARY' ? <span className="badge">요약</span> : null}
              </div>
              <div className="widget-body col" style={{ padding: 16, gap: 12 }}>
                {!detail ? <p className="t-sm muted">{detailStatus(read)}</p> : null}
                {noticeDetail ? (
                  <NoticePanel
                    role={role ?? 'viewer'}
                    layout={layout}
                    notice={noticeDetail}
                    nowMs={nowMs}
                    busy={busy}
                    onTakedown={(reason) => noticeActions.takeDown(noticeDetail, reason)}
                    onWithdraw={(reason) => noticeActions.withdraw(noticeDetail, reason)}
                    onUpload={(file) => noticeActions.uploadLetter(noticeDetail, file)}
                    onRegenerateReport={() => noticeActions.regenerate(noticeDetail)}
                  />
                ) : null}
                {dataDetail ? (
                  <DataRequestPanel
                    role={role ?? 'viewer'}
                    layout={layout}
                    request={dataDetail}
                    nowMs={nowMs}
                    busy={busy}
                    onExtract={(scope) => dataRequestActions.askExtraction(dataDetail, scope)}
                    onApprove={(fileSource) => dataRequestActions.askApproval(dataDetail, fileSource)}
                    onReject={(outcome, reason) => dataRequestActions.reject(dataDetail, outcome, reason)}
                    onSubmit={(d) => dataRequestActions.recordSubmission(dataDetail, d)}
                    onDisposalDemand={(note) => dataRequestActions.demandDisposal(dataDetail, note)}
                  />
                ) : null}
                {holdTarget && role !== 'viewer' ? <HoldSection target={holdTarget} isOpen={holdOpenFor === holdTarget.id} onOpen={() => setHoldOpenFor(holdTarget.id)} /> : null}
                {tab === 'incidents' && detail ? (
                  <IncidentPanel
                    role={role ?? 'viewer'}
                    layout={layout}
                    incident={detail}
                    nowMs={nowMs}
                    demo={demo}
                    busy={busy}
                    onDetermine={(outcome, reason) => incidentActions.determine(detail, outcome, reason)}
                    onFile={(d) => incidentActions.file(detail, d)}
                    onClose={() => incidentActions.close(detail)}
                  />
                ) : null}
                {tab === 'access-reviews' && detail ? (
                  <AccessReviewPanel
                    role={role ?? 'viewer'}
                    layout={layout}
                    demo={demo}
                    review={detail}
                    findings={read.findings}
                    myAccountId={myAccountId}
                    busy={busy}
                    evidence={evidence}
                    onEvidence={toggleEvidence}
                    onComplete={() => accessReviewActions.complete(detail)}
                    onResolve={accessReviewActions.resolve}
                  />
                ) : null}
                {!availability.register.enabled && tab === 'access-reviews' && role === 'operator' ? <p className="hint">{availability.register.reason}</p> : null}
              </div>
            </section>
          </div>
        </div>
      )}

      {registration.isOpen ? <RegisterDialog tab={tab} registration={registration} busy={busy} /> : null}

      <ReauthDialog
        open={dataRequestActions.isReauthOpen}
        act="AUTHORITY_DATA"
        title="수사기관 자료 재인증"
        description="추출 요청과 승인은 비밀번호·인증 앱 코드에 더해 등록한 패스키로 다시 확인합니다. 토큰은 이 요청 하나에만 씁니다."
        onDone={dataRequestActions.sendWithToken}
        onClose={dataRequestActions.closeReauth}
      />
    </div>
  );
}
