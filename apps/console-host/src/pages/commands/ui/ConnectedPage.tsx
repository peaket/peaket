// SCR-030 운영 명령 연결 화면(d5 §7.3). 왼쪽 카탈로그에서 명령을 고르고, 오른쪽에서 단계를 따라 내거나 지금 걸린 명령·승인 대기·기록을 본다.
// - 고른 명령은 주소(/commands/:commandId)가 정한다. 링크와 뒤로 가기로 같은 명령이 열린다.
// - 역할은 서버(GET /v1/ops/auth/sessions/me)에서 읽는다. viewer는 목록만 보고 상세를 부르지 않는다. CS 역할은 이 화면을 쓰지 않는다.
// - 갱신: 호스트가 연 늘 여는 흐름의 command 사건은 다시 읽기 방아쇠이고, 값은 REST로 다시 읽는다(model/command-sync.ts, ADR-0100).
//   DISPATCHED인 동안은 3초마다 상세를 다시 읽는다(감독 결정 2026-11-23).
// - 요청 흐름(재인증 OPS_COMMAND·멱등 키·막힘)은 model/command-actions.ts. 재인증 토큰은 대화상자에서 그 요청으로 바로 넘기고 화면 상태에 두지 않는다.
// 이 파일은 읽은 것과 부품을 잇기만 한다. 디자인 보드(ui/Page.tsx의 BoardPage)는 ?state= 미리보기에 남기고, 실제 경로는 이 화면을 쓴다.
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useLocation, useMatch, useNavigate } from 'react-router';
import { COMPOSE_PARAM, LOBBY_TEMPLATE_PARAM } from '@/entities/command';
import { ReauthDialog } from '@/features/admin-reauth/ReauthDialog';
import { useChooseEvent, useSelectedEvent, withEvent } from '@/features/event-picker';
import { NoAccess } from '@/features/screen-access';
import { ensureConsoleApi, opsApiAvailable } from '@/shared/api';
import { useOpsSession } from '@/shared/api/session-query';
import { useLayout } from '@/shared/lib/layout';
import { useLiveHost } from '@/shared/model/live-host';
import { activeCommandsChanged } from '../model/active-commands-query';
import { lockOf } from '../model/applied-commands';
import { createCommandActions } from '../model/command-actions';
import { commandAvailability, draftEventOf, isOperatorOrAbove, PHONE_BLOCKED, type CommandKind, type ConsoleRole, isCommandKind } from '../model/command-form';
import { syncCommands, type CommandSync } from '../model/command-sync';
import { useActiveCommands } from '../model/use-active-commands';
import { useApprovalsLink } from '../model/use-approvals-link';
import { useAuditCheckpoints } from '../model/use-audit-checkpoints';
import { useCommandDecisions } from '../model/use-command-decisions';
import { useCommandDetail } from '../model/use-command-detail';
import { useCommandList } from '../model/use-command-list';
import { useCommandRunner } from '../model/use-command-runner';
import { useCommandSubmit } from '../model/use-command-submit';
import { useCompose } from '../model/use-compose';
import { usePauseWatch } from '../model/use-pause-watch';
import { usePostReview } from '../model/use-post-review';
import { useReauthPrompt } from '../model/use-reauth-prompt';
import { useToast } from '../model/use-toast';
import { AppliedCommands } from './AppliedCommands';
import { AuditCheckpointsTab } from './AuditCheckpointsTab';
import { AutoResumePrompt } from './AutoResumePrompt';
import { CommandDialogs } from './CommandDialogs';
import { CommandHistory } from './CommandHistory';
import { CommandStrips } from './CommandStrips';
import { CommandTarget } from './CommandTarget';
import { ComposePanel } from './ComposePanel';
import { AutomationStopSheet } from './connected/AutomationStopSheet';
import { CommandCatalog } from './connected/CommandCatalog';
import { PauseDialog } from './connected/PauseDialog';
import { DetailPanel } from './DetailPanel';
import { KillSwitchDialog } from './KillSwitchDialog';
import { MyApprovals } from './MyApprovals';
import { TargetCutStrip } from './TargetCutStrip';
import { TargetHoldEndPrompt } from './TargetHoldEndPrompt';

/**
 * 두 사람 승인 시연 막대(데모 빌드만). 조건을 여기서 바로 적어야 운영 빌드가 이 가져오기를 통째로 지운다.
 * 지워졌는지는 출시 후보의 묶음 검사(tools/web-checks/static/assets.mjs, FE-T21)가 본다
 */
const DemoApprovalBar =
  typeof __CONSOLE_DEMO__ !== 'undefined' && __CONSOLE_DEMO__ === true
    ? lazy(() => import(/* webpackChunkName: "demo-approval" */ '@/features/demo-approval/DemoApprovalBar').then((m) => ({ default: m.DemoApprovalBar })))
    : null;
const AWAITING_APPROVAL: readonly (string | undefined)[] = ['PENDING_APPROVAL', 'REVERT_PENDING'];

/** 재인증 대화상자 글(d5 §7.3 명령 3 ④ 재인증 칸) */
const REAUTH_LINE = '실행 직전에 비밀번호와 인증 앱 코드로 다시 인증하고, 등록한 패스키로 한 번 더 확인합니다(5분 동안 한 번만 쓰는 확인).';

/** 서버 세션의 역할. 아직 모르면 null, 읽지 못하면 가장 좁은 viewer로 본다(권한은 서버가 막는다, 계획 1-1) */
function consoleRoleOf(session: ReturnType<typeof useOpsSession>['result']): ConsoleRole | null {
  if (session === null) return null;
  return session.kind === 'session' ? session.session.role : 'viewer';
}
const isCsRole = (role: ConsoleRole | null): role is 'cs_agent' | 'cs_lead' => role === 'cs_agent' || role === 'cs_lead';

export function ConnectedPage() {
  const { result: session } = useOpsSession();
  const role = consoleRoleOf(session);
  if (!opsApiAvailable()) {
    return (
      <section className="widget" role="alert">
        <div className="widget-body">
          <h1 className="t-xl">운영 명령</h1>
          <p className="t-sm muted">관제 서버 주소가 설정되지 않아 명령을 부를 수 없습니다. 콘솔을 배포한 담당자에게 알려 주세요.</p>
        </div>
      </section>
    );
  }
  if (isCsRole(role)) return <NoAccess title="운영 명령" role={role} who="열람자·운영자·총괄 책임자" />;
  const myAccountId = session?.kind === 'session' ? session.session.adminAccountId || null : null;
  return <CommandsScreen role={role} myAccountId={myAccountId} />;
}

/** role은 아직 모르면 null이다 */
function CommandsScreen({ role, myAccountId }: { role: ConsoleRole | null; myAccountId: string | null }) {
  const layout = useLayout();
  const isPhone = layout === 'phone';
  const viewRole: ConsoleRole = role ?? 'viewer';
  const canOperate = role !== null && isOperatorOrAbove(role);
  const eventId = useSelectedEvent('commands');
  const chooseEvent = useChooseEvent();
  const isLive = useLiveHost((s) => s.connected);
  const approvals = useLiveHost((s) => s.commands);
  const control = useLiveHost((s) => s.control);

  const navigate = useNavigate();
  const { search } = useLocation();
  const selectedId = useMatch('/commands/:commandId')?.params.commandId ?? null;
  const selectedRef = useRef(selectedId);
  selectedRef.current = selectedId;
  const [tab, setTab] = useState<'commands' | 'audit'>('commands');
  const [isStopOpen, setStopOpen] = useState(false);
  const [stopError, setStopError] = useState<string | null>(null);

  const client = useQueryClient();
  const syncRef = useRef<CommandSync | null>(null);
  const refresh = useCallback(() => {
    syncRef.current?.refresh();
    void activeCommandsChanged(client);
  }, [client]);

  const { toast, notify } = useToast();
  const { isReauthOpen, promptReauth, finishReauth } = useReauthPrompt();
  const list = useCommandList(search, syncRef);
  const { serverFilter, onList, onListError } = list;
  const { detail, card, isUnreadable, onDetail, onDetailError, onAnswer, clearDetail } = useCommandDetail(selectedRef);
  const active = useActiveCommands({ canReadDetail: canOperate });
  const runner = useCommandRunner({ notify, onAnswer, refresh });
  const { busy, run } = runner;
  const audit = useAuditCheckpoints({ isOpen: tab === 'audit', runner, notify });

  const actions = useMemo(() => (role ? createCommandActions({ role, layout, reauth: promptReauth }) : null), [role, layout, promptReauth]);
  const decisions = useCommandDecisions({ selectedId, detail, actions, run });
  const review = usePostReview({ commandId: detail?.commandId, role: viewRole, layout, runner, notify, refresh });
  const pause = usePauseWatch({ active, eventId, myAccountId, actions: canOperate ? actions : null, run, notify });

  const openCommand = useCallback((commandId: string) => navigate({ pathname: `/commands/${commandId}`, search: withEvent('', eventId) }), [navigate, eventId]);
  const isApprovalsView = useApprovalsLink(approvals, openCommand);
  const openOverview = () => {
    if (selectedId || isApprovalsView) navigate({ pathname: '/commands', search: withEvent('', eventId) });
  };
  const submit = useCommandSubmit({ actions, run, onSelect: openCommand });
  const compose = useCompose({ eventId, role: viewRole, layout, actions, submit });
  const { draft } = compose;

  const pickCommand = (kind: CommandKind) => {
    compose.pick(kind);
    openOverview();
  };
  // 공지 관리의 [회차에 띄우기]로 왔다. 고른 문구를 채워 열고 주소에서는 뺀다(새로 고침·뒤로 가기에 다시 열리지 않게)
  const lobbyTemplate = new URLSearchParams(search).get(LOBBY_TEMPLATE_PARAM);
  const { change: changeDraft } = compose;
  useEffect(() => {
    if (!lobbyTemplate) return;
    changeDraft({ kind: 'LOBBY_BANNER', scope: 'EVENT', eventId: eventId ?? '', templateId: lobbyTemplate, reason: '' });
    navigate({ pathname: '/commands', search: withEvent('', eventId) }, { replace: true });
  }, [lobbyTemplate, eventId, changeDraft, navigate]);
  // 대시보드의 안내에서 명령을 고르고 왔다. 그 명령의 작성 판을 열고 주소에서는 뺀다
  const composeKind = new URLSearchParams(search).get(COMPOSE_PARAM);
  const { pick } = compose;
  const pickRef = useRef(pick);
  pickRef.current = pick;
  useEffect(() => {
    if (!composeKind) return;
    if (isCommandKind(composeKind)) pickRef.current(composeKind);
    navigate({ pathname: '/commands', search: withEvent('', eventId) }, { replace: true });
  }, [composeKind, eventId, navigate]);
  const canSetTarget = commandAvailability({ role: viewRole, layout, kind: 'ADMISSION_TARGET' }).canRequest;
  const setTargetInstead = () => {
    setTab('commands');
    pickCommand('ADMISSION_TARGET');
  };
  const stopAutomation = async (reason: string) => setStopError(await submit({ kind: 'AUTOMATION_STOP', reason }, { reauth: true }, () => setStopOpen(false)));

  // 다른 명령을 고르면 앞 상세와 쓰던 결정을 거두고 새로 읽는다
  const { discard } = decisions;
  const { close: closeReview } = review;
  const readId = useRef<string | null>(null);
  useEffect(() => {
    if (readId.current === selectedId) return;
    readId.current = selectedId;
    clearDetail();
    discard();
    closeReview();
    syncRef.current?.select(selectedId);
  }, [selectedId, clearDetail, discard, closeReview]);

  // 목록·상세 다시 읽기(흐름 사건·reset·DISPATCHED 3초)
  useEffect(() => {
    if (!role || !ensureConsoleApi()) return undefined;
    const sync = syncCommands({ role, filters: serverFilter.current, onList, onDetail, onListError, onDetailError });
    syncRef.current = sync;
    if (selectedRef.current) sync.select(selectedRef.current);
    return () => {
      sync.stop();
      syncRef.current = null;
    };
  }, [role, onList, onDetail, onListError, onDetailError, serverFilter]);

  // 감사 탭을 보다가 명령 링크를 누르면 그 명령이 보이는 탭으로 돌아온다
  useEffect(() => {
    if (selectedId !== null || isApprovalsView) setTab('commands');
  }, [selectedId, isApprovalsView]);

  const isPanelOpen = selectedId !== null || (draft !== null && !isApprovalsView);
  const lock = draft ? lockOf(draft, active.rows) : null;
  const currentTarget = draft?.kind === 'ADMISSION_TARGET' && control.eventId === draftEventOf(draft) ? control.targetNow : undefined;

  const renderPanel = () => {
    if (selectedId && canOperate) {
      return (
        <>
          <DetailPanel
            detail={detail}
            card={card}
            isUnreadable={isUnreadable}
            role={viewRole}
            layout={layout}
            myAccountId={myAccountId}
            busy={busy}
            decisions={decisions}
            onExtend={() => detail?.commandId && detail.expiresAt && pause.ask({ commandId: detail.commandId, eventId: detail.eventId ?? null, expiresAt: detail.expiresAt, hold: detail.releaseHold })}
            onPostReview={review.open}
            onReload={refresh}
            onBack={openOverview}
          />
          {DemoApprovalBar && detail?.commandId && AWAITING_APPROVAL.includes(detail.state) ? (
            <Suspense fallback={null}>
              <DemoApprovalBar key={detail.commandId} commandId={detail.commandId} busy={busy} onApproveAsMe={decisions.approveAnyway} onApproved={refresh} />
            </Suspense>
          ) : null}
        </>
      );
    }
    if (draft && !isPhone && !isApprovalsView) {
      return <ComposePanel draft={draft} compose={compose} role={viewRole} layout={layout} busy={busy} lock={lock} currentTarget={currentTarget} onOpen={openCommand} onChooseEvent={chooseEvent} />;
    }
    return (
      <>
        <div className={canOperate ? 'cmd-top' : undefined}>
          <AppliedCommands active={active} onOpen={canOperate ? openCommand : null} />
          {canOperate ? <MyApprovals pending={approvals.pending} isKnown={approvals.known} onOpen={openCommand} /> : null}
        </div>
        {role && !canOperate ? <p className="t-sm muted">열람자는 목록만 봅니다. 명령의 상세와 승인은 운영자·총괄 책임자가 합니다.</p> : null}
        <CommandHistory list={list} isPhone={isPhone} onOpen={canOperate ? openCommand : null} onRetry={refresh} />
      </>
    );
  };

  return (
    <>
      <div className="page-head">
        <div className="col" style={{ gap: 4 }}>
          <h1>운영 명령</h1>
          <p className="t-sm muted">판매 중에 문제가 생기면 사람 수를 조절하거나 판매를 멈춥니다. 명령을 고르면 언제 쓰는지와 되돌리는 법이 보입니다.</p>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <span className={`badge badge-${isLive ? 'success' : 'warning'}`}>{isLive ? '실시간' : '연결 중'}</span>
          <button className="btn btn-outline" type="button" onClick={refresh} disabled={busy}>
            <i className="ic ic-refresh" aria-hidden="true" /> 새로 고침
          </button>
        </div>
      </div>

      <TargetCutStrip rows={active.rows} canReadDetail={canOperate} onSetTarget={canSetTarget ? setTargetInstead : null} />
      <CommandStrips rows={active.rows} canReadDetail={canOperate} openedId={selectedId} onOpen={openCommand} />

      <div className="tabs" role="tablist" aria-label="운영 명령 탭">
        <button className="tab" type="button" role="tab" aria-selected={tab === 'commands'} onClick={() => setTab('commands')}>
          명령
        </button>
        <button className="tab" type="button" role="tab" aria-selected={tab === 'audit'} onClick={() => setTab('audit')}>
          감사 체크포인트
        </button>
      </div>

      {tab === 'commands' && canOperate && !isPhone ? <CommandTarget eventId={eventId} onChoose={chooseEvent} /> : null}

      {tab === 'audit' ? (
        <AuditCheckpointsTab audit={audit} canCheckpoint={role === 'commander'} busy={busy} />
      ) : (
        <div className={`cmd-layout${isPanelOpen ? ' is-open' : ''}${canOperate && !isPhone ? '' : ' is-single'}`}>
          {canOperate && !isPhone ? <CommandCatalog role={viewRole} hasEvent={eventId !== null} picked={draft?.kind ?? null} onPick={pickCommand} /> : null}
          <div className="col" style={{ gap: 16, minWidth: 0 }}>
            {renderPanel()}
            {isPhone && canOperate && !selectedId ? (
              <section className="widget" aria-labelledby="h-phone">
                <div className="widget-head">
                  <h2 className="t-sm fw-b" id="h-phone">
                    명령 내기
                  </h2>
                </div>
                <div className="widget-body">
                  <p className="t-sm muted">{PHONE_BLOCKED}. 휴대폰에서는 승인·반려와, 안전 쪽 조치인 자동화 정지만 할 수 있습니다.</p>
                  {role === 'commander' ? (
                    <button className="btn btn-danger" type="button" onClick={() => setStopOpen(true)}>
                      자동화 정지
                    </button>
                  ) : null}
                </div>
              </section>
            ) : null}
          </div>
        </div>
      )}

      {compose.isConfirming && draft?.kind === 'KILL_SWITCH' ? (
        <KillSwitchDialog draft={draft} busy={busy} onClose={compose.cancelConfirm} onConfirm={(reason) => void compose.send({ ...draft, reason })} />
      ) : null}
      {isStopOpen ? <AutomationStopSheet busy={busy} error={stopError} onConfirm={(reason) => void stopAutomation(reason)} onClose={() => setStopOpen(false)} /> : null}
      {pause.open ? (
        <PauseDialog key={pause.open.commandId} eventId={pause.open.eventId} endsAtMs={pause.open.endsAtMs} isExpiring={pause.open.isExpiring} hold={pause.open.hold} isPhone={isPhone} busy={busy} onExtend={pause.extend} onResume={pause.resume} onClose={pause.close} />
      ) : null}
      {detail ? <CommandDialogs detail={detail} role={viewRole} layout={layout} myAccountId={myAccountId} busy={busy} decisions={decisions} review={review} /> : null}
      <TargetHoldEndPrompt rows={active.rows} eventId={eventId} actions={canSetTarget ? actions : null} runner={runner} onSetTarget={setTargetInstead} />
      <AutoResumePrompt onSetTarget={canSetTarget ? setTargetInstead : null} />
      <ReauthDialog open={isReauthOpen} act="OPS_COMMAND" title="명령을 보내기 전에 다시 인증해 주세요" description={REAUTH_LINE} onDone={(token) => finishReauth(token)} onClose={() => finishReauth(null)} />

      {toast ? (
        // 320px에서 긴 안내(승인 요청·재인증 실패)가 화면 밖으로 넘치지 않게 폭을 묶고 글자를 끊는다
        <div className="toast" role="status" style={{ position: 'fixed', right: 24, bottom: 24, zIndex: 120, maxWidth: 'calc(100vw - 48px)', overflowWrap: 'anywhere' }}>
          {toast}
        </div>
      ) : null}
    </>
  );
}
