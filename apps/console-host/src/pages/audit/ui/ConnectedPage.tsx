// SCR-031 감사 로그·인시던트 리플레이 연결 화면(/audit, d5 §7.4, F-03-7).
// - '감사 로그' 탭의 원천은 명령 원장(GET /v1/ops/commands)이고, 명령이 아닌 기록까지는 '모든 기록' 탭이 감사 원장(GET /v1/ops/audit-records)에서 읽는다(ADR-0679).
// - 인시던트 리플레이는 그 명령과 지난 경보(GET /v1/ops/alert-records), 공개 체크포인트를 한 시간축에 놓는다(control-tower §7).
// - 체인은 공개 체크포인트 목록·검증(GET /v1/ops/audit-checkpoints*)으로, 내보내기는 commander의 검증 묶음 경로로만 한다.
// - 역할은 서버 세션(GET /v1/ops/auth/sessions/me)에서 읽고, viewer와 CS는 상세를 부르지 않는다.
// 이 파일은 읽은 것과 부품을 잇기만 한다. 거르기·고른 기록·재생은 탭을 다녀와도 남아야 해서 탭 바깥인 여기서 든다.
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSelectedEvent } from '@/features/event-picker';
import { opsApiAvailable } from '@/shared/api';
import { failureOf } from '@/shared/api/ops-read';
import { useOpsSession } from '@/shared/api/session-query';
import { countText } from '@/shared/lib/count';
import { useLayout } from '@/shared/lib/layout';
import { auditDetailOf, bundleChoiceOf, exportBlockOf } from '../model/audit';
import { auditRowsIn, INITIAL_FILTER, isPeriodPartial, periodStartOf } from '../model/audit-filter';
import { auditCommandQuery } from '../model/audit-queries';
import { initialLedgerFilter } from '../model/ledger';
import { replaySceneOf } from '../model/replay';
import { useAlertHistory } from '../model/use-alert-history';
import { useAuditRead } from '../model/use-audit-read';
import { useBundleExport } from '../model/use-bundle-export';
import { useReplay } from '../model/use-replay';
import { AuditDetailPanel } from './connected/AuditDetailPanel';
import { AuditFilterBar } from './connected/AuditFilterBar';
import { AuditTable } from './connected/AuditTable';
import { ChainBanner } from './connected/ChainBanner';
import { DownloadRecordsPanel } from './connected/DownloadRecordsPanel';
import { ExportBundleDialog } from './connected/ExportBundleDialog';
import { LedgerPanel } from './connected/LedgerPanel';
import { OrderTrailPanel } from './connected/OrderTrailPanel';
import { ReplayNotice } from './connected/ReplayNotice';
import { ReplayPlayer } from './connected/ReplayPlayer';

const TABS = [
  { key: 'log', label: '감사 로그' },
  { key: 'ledger', label: '모든 기록' },
  { key: 'order', label: '주문 이력' },
  { key: 'downloads', label: '명단 다운로드 기록' },
] as const;

export function ConnectedPage() {
  const layout = useLayout();
  const { result: session } = useOpsSession();
  const signedRole = session?.kind === 'session' ? session.session.role : null;
  const role = signedRole === 'commander' || signedRole === 'operator' ? signedRole : 'viewer';
  const canDetail = role !== 'viewer';
  /** 모든 기록과 명단 다운로드 기록은 상세와 같은 두 역할, 지난 경보는 CS를 뺀 관제 역할이 읽는다. 세션을 받는 중이면 null이다 */
  const canReadDownloads = session === null ? null : canDetail;
  /** 모든 기록의 거르기. 탭을 다녀와도 남는다 */
  const [ledgerFilter, setLedgerFilter] = useState(() => initialLedgerFilter(Date.now()));
  const canReadAlerts = session === null ? null : canDetail || signedRole === 'viewer';
  const [orderRef, setOrderRef] = useState<string | null>(null);
  const eventId = useSelectedEvent('audit');
  /** 고른 회차의 기록만 볼지. 전체에 건 명령(자동화 정지 등)은 회차가 없어 모두 보기에서만 나온다 */
  const [isEventOnly, setEventOnly] = useState(true);
  const scopedEventId = isEventOnly ? eventId : null;
  const read = useAuditRead(scopedEventId);

  const [tab, setTab] = useState<(typeof TABS)[number]['key']>('log');
  const [filter, setFilter] = useState(INITIAL_FILTER);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  /** 고른 명령의 감사 기록 가운데 검증 묶음으로 낼 하나. 명령을 바꾸면 비운다 */
  const [recordSeq, setRecordSeq] = useState<number | null>(null);
  const selectCommand = (commandId: string | null) => {
    setSelectedId(commandId);
    setRecordSeq(null);
  };
  const detailRead = useQuery({ ...auditCommandQuery(selectedId ?? ''), enabled: canDetail && selectedId !== null, select: auditDetailOf });
  const detail = detailRead.data ?? null;

  const startMs = periodStartOf(filter, read.readAtMs);
  const filtered = useMemo(() => auditRowsIn(read.rows, filter, read.readAtMs), [read.rows, filter, read.readAtMs]);
  const history = useAlertHistory({ eventId: scopedEventId, period: filter.period, canRead: canReadAlerts });
  const scene = useMemo(
    () =>
      replaySceneOf({
        rows: filtered,
        heldRows: auditRowsIn(read.rows, { ...filter, period: 'all' }, read.readAtMs),
        checkpoints: read.checkpoints,
        alerts: history.alerts,
        fromMs: startMs,
        nowMs: read.readAtMs,
      }),
    [filtered, read.rows, read.checkpoints, read.readAtMs, filter, history.alerts, startMs],
  );
  const replay = useReplay(scene);
  const isPartial = read.hasRows && isPeriodPartial(read.rows, read.hasMore, startMs);

  const bundleChoice = bundleChoiceOf(detail, recordSeq);
  const exportBlock = exportBlockOf({ role, layout });
  const bundle = useBundleExport(bundleChoice);

  const reload = () => {
    void read.reload();
    if (canReadAlerts) history.reload();
    if (canDetail && selectedId !== null) void detailRead.refetch();
  };

  if (!opsApiAvailable()) {
    return (
      <section className="widget" role="alert">
        <div className="widget-body t-sm">관제 서버 주소가 설정되지 않아 감사 기록을 부를 수 없습니다. 콘솔을 배포한 담당자에게 알려 주세요.</div>
      </section>
    );
  }

  const isWide = layout === 'desktop';
  /** 좁은 화면은 표를 먼저 보이고, 고르면 상세로 바꾼다(d5 §3.9) */
  const isListShown = isWide || selectedId === null;
  const isDetailShown = selectedId !== null;

  return (
    <>
      <div className="page-head">
        <div className="col" style={{ gap: 4 }}>
          <h1>감사 로그·인시던트 리플레이</h1>
          <p className="t-sm muted">누가 어떤 운영 명령을 왜 냈고 어떻게 끝났는지 보고, 사고가 났던 때를 시간 순서대로 다시 돌려 봅니다. 기록은 고칠 수 없고, 고친 흔적은 감사 체인 검증에서 드러납니다.</p>
        </div>
        <button className="btn btn-outline" type="button" onClick={reload} disabled={read.isRefreshing}>
          <i className="ic ic-refresh" aria-hidden="true" /> 새로 고침
        </button>
      </div>

      {read.chain ? <ChainBanner chain={read.chain} /> : null}
      {!read.chain && read.isChecking && !read.isChainUnreadable ? (
        <p className="t-sm muted" role="status">
          감사 체인을 확인하는 중…
        </p>
      ) : null}
      {read.isChainUnreadable ? (
        <div className="banner banner-warning" role="alert">
          <div className="banner-body">감사 체크포인트를 읽지 못해 체인이 온전한지 알 수 없습니다. 새로 고침 해 주세요.</div>
        </div>
      ) : null}
      {bundle.notice ? (
        <div className="banner banner-success" role="status">
          <div className="banner-body">{bundle.notice}</div>
        </div>
      ) : null}
      {read.failure ? (
        <div className="banner banner-danger" role="alert">
          <div className="banner-body">{failureOf(read.failure).status === 403 ? '감사 기록을 볼 권한이 없습니다' : '감사 기록을 읽지 못했습니다'}</div>
          <button className="btn btn-outline btn-sm" type="button" onClick={reload}>
            다시 시도
          </button>
        </div>
      ) : null}

      <div className="tabs" role="tablist" aria-label="감사 화면 탭">
        {TABS.map(({ key, label }) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} className="tab" onClick={() => setTab(key)}>
            {label}
          </button>
        ))}
      </div>

      {tab === 'ledger' ? (
        <LedgerPanel
          canRead={canReadDownloads}
          filter={ledgerFilter}
          onFilter={setLedgerFilter}
          exportBlock={exportBlockOf({ role, layout }, '감사 원장')}
          isPhone={layout === 'phone'}
        />
      ) : null}
      {tab === 'order' ? <OrderTrailPanel orderRef={orderRef} onOrderRef={setOrderRef} /> : null}
      {tab === 'downloads' ? (
        <DownloadRecordsPanel canRead={canReadDownloads} eventId={eventId} isEventOnly={isEventOnly} onEventOnly={setEventOnly} isPhone={layout === 'phone'} />
      ) : null}
      {tab === 'log' ? (
        <div className="col" style={{ gap: 16 }}>
          <div className={`audit-layout${isWide && isDetailShown ? ' has-detail' : ''}`}>
            {isListShown ? (
              <section className="widget" aria-labelledby="audit-list-h">
                <div className="widget-head">
                  <h2 className="t-sm fw-b" id="audit-list-h">
                    감사 기록
                  </h2>
                  <span className="actions badge">{countText(read.hasRows, filtered.length)}</span>
                </div>
                <div className="widget-body">
                  <AuditFilterBar filter={filter} onFilter={setFilter} eventId={eventId} isEventOnly={isEventOnly} onEventOnly={setEventOnly} />
                  {read.isRowsPending ? (
                    <p className="t-sm muted" role="status">
                      감사 기록을 불러오는 중…
                    </p>
                  ) : null}
                  {read.hasRows ? <AuditTable rows={filtered} selectedId={selectedId} onSelect={selectCommand} isPhone={layout === 'phone'} /> : null}
                  {isPartial ? (
                    <div className="row wrap" style={{ gap: 8 }}>
                      <button className="btn btn-outline btn-sm" type="button" disabled={read.isLoadingMore} onClick={read.loadMore}>
                        {read.isLoadingMore ? '불러오는 중…' : '더 오래된 기록 보기'}
                      </button>
                      <span className="t-xs muted">이 기간에 아직 불러오지 않은 기록이 있습니다.</span>
                      {read.isMoreFailed ? (
                        <span className="error-msg" role="alert">
                          더 불러오지 못했습니다. 다시 눌러 주세요
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </section>
            ) : null}
            {isDetailShown ? (
              <AuditDetailPanel
                selectedId={selectedId}
                canDetail={canDetail}
                detail={detail}
                isUnreadable={detailRead.isLoadingError}
                onRetry={() => void detailRead.refetch()}
                onBack={isWide ? null : () => selectCommand(null)}
                recordSeq={recordSeq}
                onPickRecord={setRecordSeq}
                bundleChoice={bundleChoice}
                exportBlock={exportBlock}
                onOpenExport={bundle.open}
              />
            ) : null}
          </div>
          <ReplayPlayer
            scene={scene}
            known={read.hasRows}
            notice={<ReplayNotice history={history} period={filter.period} isPartial={isPartial} isAllEvents={scopedEventId === null} />}
            layout={layout}
            positionMs={replay.positionMs}
            playing={replay.isPlaying}
            speed={replay.speed}
            onToggle={replay.toggle}
            onSeek={replay.seek}
            onSpeed={replay.setSpeed}
          />
        </div>
      ) : null}

      <ExportBundleDialog
        key={bundle.sentCount}
        open={bundle.isOpen}
        block={exportBlock}
        target={bundleChoice.ok ? bundleChoice.target : null}
        busy={bundle.isBusy}
        error={bundle.error}
        onConfirm={(reason) => void bundle.send(reason)}
        onClose={bundle.close}
      />
    </>
  );
}
