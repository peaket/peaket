// SCR-031 감사 로그·인시던트 리플레이 연결 화면(/audit, d5 §7.4, F-03-7).
// - 감사 행의 원천은 명령 원장(GET /v1/ops/commands)이다. 감사 원장 행 조회 경로는 아직 계약에 없어(계획 1-1, 남은 위험 1)
//   명령 원장을 쓰고, 명단 다운로드 기록·원본 로그 내보내기는 '원천 연결 전'으로 둔다.
// - 체인은 체크포인트 목록·검증(GET /v1/ops/audit-checkpoints*)으로, 내보내기는 commander의 검증 묶음 경로로만 한다.
// - 역할은 서버 세션(GET /v1/ops/auth/sessions/me)에서 읽고, viewer는 상세를 부르지 않는다. 위 상태 바는 덮지 않는다(계획 1-1).
// 이 파일은 읽은 것과 부품을 잇기만 한다. 거르기·고른 기록·재생은 탭을 다녀와도 남아야 해서 탭 바깥인 여기서 든다.
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import { opsApiAvailable } from '@/shared/api';
import { failureOf } from '@/shared/api/ops-read';
import { useOpsSession } from '@/shared/api/session-query';
import { countText } from '@/shared/lib/count';
import { useLayout } from '@/shared/lib/layout';
import { auditDetailOf, bundleChoiceOf, exportAvailability, replayTimelineOf } from '../model/audit';
import { auditRowsIn, INITIAL_FILTER } from '../model/audit-filter';
import { auditCommandQuery } from '../model/audit-queries';
import { useAuditRead } from '../model/use-audit-read';
import { useBundleExport } from '../model/use-bundle-export';
import { useReplay } from '../model/use-replay';
import { AuditDetailPanel } from './connected/AuditDetailPanel';
import { AuditFilterBar } from './connected/AuditFilterBar';
import { AuditTable } from './connected/AuditTable';
import { ChainBanner } from './connected/ChainBanner';
import { DownloadRecordsPanel } from './connected/DownloadRecordsPanel';
import { ExportBundleDialog } from './connected/ExportBundleDialog';
import { ReplayPlayer } from './connected/ReplayPlayer';

const TABS = [
  { key: 'log', label: '감사 로그' },
  { key: 'downloads', label: '명단 다운로드 기록' },
] as const;

export function ConnectedPage() {
  const layout = useLayout();
  const [sp] = useSearchParams();
  const { result: session } = useOpsSession();
  const signedRole = session?.kind === 'session' ? session.session.role : null;
  const role = signedRole === 'commander' || signedRole === 'operator' ? signedRole : 'viewer';
  const canDetail = role !== 'viewer';
  const read = useAuditRead(sp.get('event'));

  const [tab, setTab] = useState<(typeof TABS)[number]['key']>('log');
  const [filter, setFilter] = useState(INITIAL_FILTER);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  /** 고른 명령의 감사 기록 가운데 검증 묶음으로 낼 하나. 명령을 바꾸면 비운다 */
  const [recordSeq, setRecordSeq] = useState<number | null>(null);
  const selectCommand = (commandId: string) => {
    setSelectedId(commandId);
    setRecordSeq(null);
  };
  const detailRead = useQuery({ ...auditCommandQuery(selectedId ?? ''), enabled: canDetail && selectedId !== null, select: auditDetailOf });
  const detail = detailRead.data ?? null;

  const filtered = useMemo(() => auditRowsIn(read.rows, filter, read.readAtMs), [read.rows, filter, read.readAtMs]);
  const timeline = useMemo(() => replayTimelineOf(filtered, read.checkpoints), [filtered, read.checkpoints]);
  const replay = useReplay(timeline);

  const bundleChoice = bundleChoiceOf(detail, recordSeq);
  const bundle = useBundleExport(bundleChoice);

  const reload = () => {
    void read.reload();
    if (canDetail && selectedId !== null) void detailRead.refetch();
  };

  if (!opsApiAvailable()) {
    return (
      <section className="widget" role="alert">
        <div className="widget-body t-sm">관제 API 주소가 설정되지 않아 감사 기록을 부를 수 없습니다.</div>
      </section>
    );
  }

  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="page-head">
        <div className="col" style={{ gap: 4 }}>
          <h1>감사 로그·인시던트 리플레이</h1>
          <p className="t-sm muted">명령 원장과 감사 체크포인트를 읽습니다. 원본 로그·명단 다운로드 기록은 원천 연결 전입니다.</p>
        </div>
        <button className="btn btn-outline" type="button" onClick={reload} disabled={read.isRefreshing}>
          <i className="ic ic-refresh" aria-hidden="true" /> 새로 고침
        </button>
      </div>

      {/* 체크포인트를 받지 못한 동안 '기록 없음'이라고 적지 않는다 */}
      {read.isReady || read.checkpoints.length > 0 ? <ChainBanner chain={read.chain} /> : null}

      {bundle.notice ? (
        <div className="banner banner-info" role="status">
          <div className="banner-body">{bundle.notice}</div>
        </div>
      ) : null}
      {read.failure ? (
        <div className="banner banner-danger" role="alert">
          <div className="banner-body">{failureOf(read.failure).status === 403 ? '감사 기록을 볼 권한이 없습니다' : '감사 기록을 읽지 못했습니다. 잠시 뒤 다시 시도해 주세요'}</div>
        </div>
      ) : null}

      <div className="row" role="tablist" aria-label="감사 화면 탭">
        {TABS.map(({ key, label }) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} className={tab === key ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm'} onClick={() => setTab(key)}>
            {label}
          </button>
        ))}
      </div>

      {tab === 'downloads' ? (
        <DownloadRecordsPanel />
      ) : (
        <div className="grid-12" style={{ rowGap: 16, alignItems: 'start' }}>
          <section className="widget span-8" aria-labelledby="audit-list-h">
            <div className="widget-head">
              <h2 className="t-sm fw-b" id="audit-list-h">감사 기록</h2>
              <span className="badge">{countText(read.hasRows, filtered.length)}</span>
            </div>
            <div className="widget-body col" style={{ padding: 12, gap: 10 }}>
              <AuditFilterBar filter={filter} onFilter={setFilter} />
              {read.isRowsPending ? <p className="t-sm muted" role="status">감사 기록을 불러오는 중…</p> : null}
              {read.hasRows ? <AuditTable rows={filtered} selectedId={selectedId} onSelect={selectCommand} /> : null}
            </div>
          </section>

          <div className="span-4 col" style={{ gap: 16 }}>
            <AuditDetailPanel
              selectedId={selectedId}
              canDetail={canDetail}
              detail={detail}
              isUnreadable={detailRead.isLoadingError}
              recordSeq={recordSeq}
              onPickRecord={setRecordSeq}
              bundleChoice={bundleChoice}
              exportable={exportAvailability({ role, layout })}
              onOpenExport={bundle.open}
            />
            {layout !== 'phone' ? (
              <ReplayPlayer
                timeline={timeline}
                known={read.isReady}
                layout={layout}
                positionMs={replay.positionMs}
                playing={replay.isPlaying}
                speed={replay.speed}
                onToggle={replay.toggle}
                onSeek={replay.seek}
                onSpeed={replay.setSpeed}
              />
            ) : null}
          </div>
        </div>
      )}

      <ExportBundleDialog
        key={bundle.sentCount}
        open={bundle.isOpen}
        role={role}
        layout={layout}
        target={bundleChoice.ok ? bundleChoice.target : null}
        busy={bundle.isBusy}
        error={bundle.error}
        onConfirm={(reason) => void bundle.send(reason)}
        onClose={bundle.close}
      />
    </div>
  );
}
