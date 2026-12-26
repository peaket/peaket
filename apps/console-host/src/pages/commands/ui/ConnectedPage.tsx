// SCR-030 연결 화면: 명령 1·3·6(결제 갈래)을 dry-run·재인증·2인 승인을 거쳐 내고, 받는 쪽 ack와 되돌리기를 명령 카드로 본다(F-03-4, OPS-390).
// 목록·상세·승인·반려·다시 시도와 감사 체크포인트 탭은 BAT-465(GAT-300·GAT-310)에서 왔다.
// - 역할은 서버(GET /v1/ops/auth/sessions/me)에서 읽는다. 미리보기 ?role=은 보드(?state=)에서만 쓴다. viewer는 목록만 보고 상세를 부르지 않는다.
// - 갱신: 호스트가 연 늘 여는 흐름의 command 사건은 다시 읽기 방아쇠이고, 값은 REST로 다시 읽는다(model/command-sync.ts, ADR-0100).
//   DISPATCHED인 동안은 3초마다 상세를 다시 읽는다(감독 결정 2026-11-23).
// - 요청 흐름(재인증 OPS_COMMAND·멱등 키·막힘)은 model/command-actions.ts. 재인증 토큰은 대화상자에서 그 요청으로 바로 넘기고 화면 상태에 두지 않는다.
// - 위 상태 바(자동 제어·단계)는 덮지 않는다(호스트가 받은 실제 값 그대로, 계획 1-11).
// 이 파일은 목록·상세 읽기와 배치만 한다. 작성은 use-simple-command·MoreCommands, 고른 명령의 처리는 use-command-decisions·use-post-review, 감사 탭은 use-audit-checkpoints가 갖는다.
// 디자인 보드(ui/Page.tsx의 BoardPage)는 ?state= 미리보기에 남기고, 실제 경로는 이 화면을 쓴다.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { ReauthDialog } from '@/features/admin-reauth/ReauthDialog';
import { ensureConsoleApi, opsApiAvailable } from '@/shared/api';
import { setLiveEvent } from '@/shared/api/live';
import { useOpsSession } from '@/shared/api/session-query';
import { useLayout } from '@/shared/lib/layout';
import { useLiveHost } from '@/shared/model/live-host';
import { createCommandActions } from '../model/command-actions';
import type { CommandDraft, ConsoleRole } from '../model/command-form';
import { syncCommands, type CommandSync } from '../model/command-sync';
import { commandListFilterOf, stateLabel, typeLabel, type CommandRow } from '../model/commands';
import { useAuditCheckpoints } from '../model/use-audit-checkpoints';
import { useCommandDecisions } from '../model/use-command-decisions';
import { useCommandDetail } from '../model/use-command-detail';
import { useCommandList } from '../model/use-command-list';
import { useCommandRunner } from '../model/use-command-runner';
import { useCommandSubmit } from '../model/use-command-submit';
import { usePostReview } from '../model/use-post-review';
import { useReauthPrompt } from '../model/use-reauth-prompt';
import { useSimpleCommand } from '../model/use-simple-command';
import { useToast } from '../model/use-toast';
import { AuditCheckpointsTab } from './AuditCheckpointsTab';
import { AutoResumePrompt } from './AutoResumePrompt';
import { CommandDialogs } from './CommandDialogs';
import { CommandList } from './CommandList';
import { CommandStrips } from './CommandStrips';
import { CommandCatalog } from './connected/CommandCatalog';
import { KillSwitchConfirm } from './connected/KillSwitchConfirm';
import { MoreCommands } from './connected/MoreCommands';
import { SelectedCommand } from './SelectedCommand';
import { SimpleCommandPanel } from './SimpleCommandPanel';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 재인증 대화상자 글(d5 §7.3 명령 3 ④ 재인증 칸) */
const REAUTH_LINE = '실행 직전에 비밀번호와 인증 앱 코드로 다시 인증하고, 등록한 패스키로 한 번 더 확인합니다(5분 재인증 토큰).';

/** 서버 세션의 역할. 아직 모르면 null, 읽지 못하면 가장 좁은 viewer로 본다(권한은 서버가 막는다, 계획 1-1) */
function consoleRoleOf(session: ReturnType<typeof useOpsSession>['result']): ConsoleRole | null {
  if (session === null) return null;
  const role = session.kind === 'session' ? session.session.role : null;
  return role === 'commander' || role === 'operator' ? role : 'viewer';
}

/** 상세 카드를 그리지 않을 때의 글 */
function DetailPlaceholder({ canDetail, row, selectedId }: { canDetail: boolean; row: CommandRow | null; selectedId: string | null }) {
  if (canDetail) return <p className="t-sm muted" style={{ marginTop: 12 }}>{selectedId ? '불러오는 중…' : '가운데 목록에서 명령을 고르세요.'}</p>;
  if (!row) return <p className="t-sm muted" style={{ marginTop: 12 }}>viewer는 목록만 봅니다.</p>;
  return (
    <p className="t-sm" style={{ marginTop: 12 }}>
      {typeLabel(row.type)} · {stateLabel(row.state)} — viewer는 목록만 봅니다.
    </p>
  );
}

export function ConnectedPage() {
  const layout = useLayout();
  const [params] = useSearchParams();
  const eventParam = params.get('event');
  const eventId = eventParam && UUID.test(eventParam) ? eventParam.toLowerCase() : null;
  // 목록 주소의 state·type(F-07-4 T2: SCR-048·SCR-046에서 바로 오는 길). 처음 한 번만 읽는다
  const [urlFilter] = useState(() => commandListFilterOf(params));
  const { result: session } = useOpsSession();
  const role = consoleRoleOf(session);
  const viewRole: ConsoleRole = role ?? 'viewer';
  const myAccountId = session?.kind === 'session' ? session.session.adminAccountId || null : null;
  const canDetail = role === 'operator' || role === 'commander';
  const isLive = useLiveHost((s) => s.connected);

  const [tab, setTab] = useState<'commands' | 'audit'>('commands');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [moreError, setMoreError] = useState<string | null>(null);
  const selectedRef = useRef(selectedId);
  selectedRef.current = selectedId;
  const syncRef = useRef<CommandSync | null>(null);
  const refresh = useCallback(() => syncRef.current?.refresh(), []);

  const { toast, notify } = useToast();
  const { isReauthOpen, promptReauth, finishReauth } = useReauthPrompt();
  const list = useCommandList(urlFilter, syncRef);
  const { setLoad, listFilter } = list;
  const { detail, card, nowMs, onDetail, onAnswer, clearDetail } = useCommandDetail(selectedRef);
  const runner = useCommandRunner({ notify, onAnswer, refresh });
  const { busy } = runner;
  const audit = useAuditCheckpoints({ isOpen: tab === 'audit', runner, notify });

  const actions = useMemo(() => (role ? createCommandActions({ role, layout, reauth: promptReauth }) : null), [role, layout, promptReauth]);
  const dryRunMore = useCallback(
    (d: CommandDraft) => (actions ? actions.dryRun(d) : Promise.resolve({ kind: 'blocked' as const, reason: '권한을 확인하는 중입니다' })),
    [actions],
  );
  const decisions = useCommandDecisions({ selectedId, detail, actions, run: runner.run });
  const review = usePostReview({ commandId: detail?.commandId, role: viewRole, layout, runner, notify, refresh });
  const selectCommand = (commandId: string) => {
    if (commandId !== selectedId) {
      decisions.discard();
      review.close();
    }
    setSelectedId(commandId);
  };
  const submit = useCommandSubmit({ actions, run: runner.run, onSelect: selectCommand });
  const command = useSimpleCommand({ eventId, actions, submit });
  const { draft } = command;
  const sendMore = async (d: CommandDraft, opts: { reauth: boolean }) => {
    setMoreError(null);
    const problem = await submit(d, opts, () => undefined);
    if (problem !== null) setMoreError(problem);
  };

  // 고른 회차(?event=)를 늘 여는 흐름에 알린다(대시보드와 같은 길)
  useEffect(() => {
    if (opsApiAvailable()) setLiveEvent(eventId, 'commands');
  }, [eventId]);

  // 목록·상세 다시 읽기(흐름 사건·reset·DISPATCHED 3초)
  useEffect(() => {
    if (!role || !ensureConsoleApi()) return;
    const sync = syncCommands({
      role,
      filters: listFilter.current,
      onList: (page) => {
        setLoad({ kind: 'ready', ...page });
        setSelectedId((prev) => prev ?? page.items[0]?.commandId ?? null);
      },
      onDetail,
      onListError: () => setLoad({ kind: 'error', message: '명령 목록을 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요.' }),
      onDetailError: () => notify('명령 상세를 불러오지 못했습니다.'),
    });
    syncRef.current = sync;
    if (selectedRef.current) sync.select(selectedRef.current);
    return () => {
      sync.stop();
      syncRef.current = null;
    };
  }, [role, onDetail, notify, setLoad, listFilter]);

  // 다른 명령을 고르면 앞 상세를 거두고 새로 읽는다
  useEffect(() => {
    clearDetail();
    setMoreError(null);
    syncRef.current?.select(selectedId);
  }, [selectedId, clearDetail]);

  if (!opsApiAvailable()) {
    return (
      <section className="widget" role="alert">
        <h1 className="t-xl">운영 명령</h1>
        <p className="t-sm muted">관제 API 주소가 설정되지 않아 명령 목록을 부를 수 없습니다. 빌드의 `PEAKET_OPS_API_ORIGIN`을 확인해 주세요.</p>
      </section>
    );
  }

  const isPhone = layout === 'phone';
  const columnClass = `${isPhone ? 'span-12' : 'span-4'} col`;

  return (
    <>
      {/* 휴대폰(320px)에서는 제목과 오른쪽 단추를 세로로 쌓아 제목이 한 글자씩 줄바꿈되지 않게 한다(계획 §9·§10) */}
      <div className={isPhone ? 'col' : 'row between'} style={{ alignItems: isPhone ? 'flex-start' : 'flex-end', gap: isPhone ? 8 : 24 }}>
        <div className="col" style={{ gap: 4 }}>
          <h1 className="t-xl">운영 명령</h1>
          <p className="t-sm muted">명령을 내고, 받는 서버들의 적용 확인과 감사 체크포인트를 봅니다. 2인 명령은 요청자와 다른 운영자만 승인할 수 있습니다.</p>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <span className={`badge badge-${isLive ? 'success' : 'warning'}`} title="관제 SSE(/v1/ops/live) 연결 상태">
            {isLive ? '실시간' : '연결 중'}
          </span>
          <button className="btn btn-outline" type="button" onClick={refresh} disabled={busy}>
            <i className="ic ic-refresh" aria-hidden="true" /> 새로 고침
          </button>
        </div>
      </div>

      <CommandStrips detail={detail} nowMs={nowMs} />

      <div className="tabs" style={{ marginTop: 16 }} role="tablist" aria-label="운영 명령 탭">
        <button className={tab === 'commands' ? 'tab active' : 'tab'} type="button" role="tab" aria-selected={tab === 'commands'} onClick={() => setTab('commands')}>
          명령
        </button>
        <button className={tab === 'audit' ? 'tab active' : 'tab'} type="button" role="tab" aria-selected={tab === 'audit'} onClick={() => setTab('audit')}>
          감사 체크포인트
        </button>
      </div>

      {tab === 'commands' ? (
        <div className="grid-12" style={{ rowGap: 16, alignItems: 'start', marginTop: 16 }}>
          <div className={columnClass} style={{ gap: 16 }}>
            {role ? <CommandCatalog role={role} layout={layout} picked={draft?.kind ?? null} onPick={command.pick} /> : null}
            {role ? <MoreCommands role={role} layout={layout} eventId={eventId} busy={busy} error={moreError} onDirty={() => setMoreError(null)} onDryRun={dryRunMore} onSend={(d, opts) => void sendMore(d, opts)} /> : null}
            {draft && !isPhone ? <SimpleCommandPanel draft={draft} command={command} role={viewRole} layout={layout} eventId={eventId} busy={busy} /> : null}
          </div>

          <div className={columnClass} style={{ gap: 16 }}>
            <CommandList list={list} selectedId={selectedId} onSelect={selectCommand} />
          </div>

          <div className={columnClass} style={{ gap: 16 }}>
            <section className="widget" aria-labelledby="h-detail">
              <div className="widget-head">
                <h2 className="t-sm fw-b" id="h-detail">명령 상세</h2>
                {!isLive && detail ? <span className="badge badge-warning">연결 중</span> : null}
              </div>
              {canDetail && detail && card ? (
                <SelectedCommand detail={detail} card={card} role={viewRole} layout={layout} busy={busy} decisions={decisions} onPostReview={review.open} />
              ) : (
                <DetailPlaceholder canDetail={canDetail} row={list.items.find((c) => c.commandId === selectedId) ?? null} selectedId={selectedId} />
              )}
            </section>
          </div>
        </div>
      ) : (
        <AuditCheckpointsTab audit={audit} layout={layout} canCheckpoint={role === 'commander'} busy={busy} />
      )}

      {command.killOpen && draft?.kind === 'KILL_SWITCH' ? (
        <KillSwitchConfirm
          scope={draft.scope}
          {...(draft.eventId ? { eventId: draft.eventId } : {})}
          initialReason={draft.reason}
          busy={busy}
          onClose={() => command.setKillOpen(false)}
          onConfirm={(reason) => void command.send({ ...draft, reason })}
        />
      ) : null}
      {detail ? <CommandDialogs detail={detail} role={viewRole} layout={layout} myAccountId={myAccountId} busy={busy} decisions={decisions} review={review} /> : null}
      <AutoResumePrompt />
      <ReauthDialog open={isReauthOpen} act="OPS_COMMAND" title="명령을 보내기 전에 다시 인증해 주세요" description={REAUTH_LINE} onDone={(token) => finishReauth(token)} onClose={() => finishReauth(null)} />

      {toast ? (
        // 320px에서 긴 안내(승인 요청·재인증 실패)가 화면 밖으로 넘치지 않게 폭을 묶고 글자를 끊는다
        <div className="toast" role="status" style={{ position: 'fixed', right: 24, bottom: 24, zIndex: 20, maxWidth: 'calc(100vw - 48px)', overflowWrap: 'anywhere' }}>
          {toast}
        </div>
      ) : null}
    </>
  );
}
