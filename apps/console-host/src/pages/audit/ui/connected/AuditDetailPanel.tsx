// SCR-031 고른 기록의 상세와 검증 묶음으로 가는 단추(d5 §7.4). 서버 글은 텍스트 노드로만 그린다(ASVS 1.2.1).
import type { AuditDetail, BundleTarget, ExportAvailability } from '../../model/audit';

export interface AuditDetailPanelProps {
  selectedId: string | null;
  /** viewer는 상세를 부르지 않는다 */
  canDetail: boolean;
  detail: AuditDetail | null;
  isUnreadable: boolean;
  bundleTarget: BundleTarget | null;
  exportable: ExportAvailability;
  /** 앞 시도의 오류 글을 지우고 연다 */
  onStartExport(): void;
  onOpenExport(): void;
}

function formatKst(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '—';
  return new Date(t).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', hour12: false });
}

function DetailBody({ detail, selectedId }: { detail: AuditDetail; selectedId: string | null }) {
  const { params, dryRun, delivery } = detail;
  return (
    <>
      <p className="t-sm">{detail.reason || '사유 없음'}</p>
      <dl className="kv t-sm">
        <dt>명령</dt><dd>{detail.commandId || selectedId}</dd>
        <dt>유형</dt><dd>{detail.type}</dd>
        <dt>상태</dt><dd>{detail.state}</dd>
        <dt>접수</dt><dd>{formatKst(detail.createdAt)}</dd>
        <dt>ack</dt><dd>{formatKst(detail.ackedAt)}</dd>
        <dt>승인자</dt><dd>{detail.approvals.length > 0 ? detail.approvals.join(', ') : '—'}</dd>
      </dl>
      <details>
        <summary className="t-sm">매개변수·dry-run·전달</summary>
        <pre className="t-xs" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{JSON.stringify({ params, dryRun, delivery }, null, 2)}</pre>
      </details>
    </>
  );
}

export function AuditDetailPanel({ selectedId, canDetail, detail, isUnreadable, bundleTarget, exportable, onStartExport, onOpenExport }: AuditDetailPanelProps) {
  const isExportBlocked = !exportable.bundle || bundleTarget === null;
  return (
    <section className="widget" aria-labelledby="audit-detail-h">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="audit-detail-h">기록 상세</h2>
        {exportable.bundle ? (
          <button className="btn btn-outline btn-sm" type="button" onClick={onStartExport} aria-disabled={bundleTarget === null}>
            검증 묶음
          </button>
        ) : null}
      </div>
      <div className="widget-body col" style={{ padding: 12, gap: 8 }}>
        {!selectedId ? <p className="t-sm muted">왼쪽에서 기록을 고르세요.</p> : null}
        {selectedId && !canDetail ? <p className="t-sm muted">상세는 operator·commander만 볼 수 있습니다. 목록 요약만 보입니다.</p> : null}
        {isUnreadable ? <p className="error-msg" role="alert">명령 상세를 읽지 못했습니다</p> : null}
        {detail ? <DetailBody detail={detail} selectedId={selectedId} /> : null}
        {bundleTarget ? (
          <p className="t-xs muted">검증 묶음은 체크포인트 {bundleTarget.checkpointId} 구간에서 냅니다.</p>
        ) : null}
        <button className="btn btn-ghost btn-sm" type="button" onClick={onOpenExport} disabled={isExportBlocked} aria-disabled={isExportBlocked} title={exportable.bundle ? undefined : exportable.reason}>
          검증 묶음 내보내기
        </button>
      </div>
    </section>
  );
}
