// SCR-031 고른 기록의 상세와 검증 묶음으로 가는 단추(d5 §7.4). 서버 글은 텍스트 노드로만 그린다(ASVS 1.2.1).
import type { AuditDetail, AuditRecordRef, BundleChoice, ExportAvailability } from '../../model/audit';

export interface AuditDetailPanelProps {
  selectedId: string | null;
  /** viewer는 상세를 부르지 않는다 */
  canDetail: boolean;
  detail: AuditDetail | null;
  isUnreadable: boolean;
  /** 검증 묶음으로 낼 감사 기록의 번호 */
  recordSeq: number | null;
  onPickRecord(seq: number): void;
  bundleChoice: BundleChoice;
  exportable: ExportAvailability;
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

/** 명령 하나가 남긴 여러 감사 기록 가운데 검증 묶음으로 낼 한 줄을 고른다(ADR-0612) */
function RecordPicker({ records, pickedSeq, onPick }: { records: readonly AuditRecordRef[]; pickedSeq: number | null; onPick(seq: number): void }) {
  return (
    <fieldset className="col" style={{ gap: 6, border: 0, margin: 0, padding: 0 }}>
      <legend className="label">검증 묶음으로 낼 감사 기록</legend>
      {records.map(({ seq, label, createdAt }) => (
        <label className="check-row" key={seq} htmlFor={`audit-record-${seq}`}>
          <input className="rd" type="radio" name="audit-record" id={`audit-record-${seq}`} value={seq} checked={pickedSeq === seq} onChange={() => onPick(seq)} />
          <span className="t-sm">
            #{seq} {label} · {formatKst(createdAt)}
          </span>
        </label>
      ))}
    </fieldset>
  );
}

export function AuditDetailPanel({ selectedId, canDetail, detail, isUnreadable, recordSeq, onPickRecord, bundleChoice, exportable, onOpenExport }: AuditDetailPanelProps) {
  /** 고르기 전과 상세를 받기 전에는 위의 안내가 까닭이다 */
  const hasExportState = exportable.bundle && detail !== null;
  const isExportBlocked = !exportable.bundle || !bundleChoice.ok;
  return (
    <section className="widget" aria-labelledby="audit-detail-h">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="audit-detail-h">기록 상세</h2>
        {exportable.bundle ? (
          <button className="btn btn-outline btn-sm" type="button" onClick={onOpenExport} disabled={isExportBlocked}>
            검증 묶음
          </button>
        ) : null}
      </div>
      <div className="widget-body col" style={{ padding: 12, gap: 8 }}>
        {!selectedId ? <p className="t-sm muted">왼쪽에서 기록을 고르세요.</p> : null}
        {selectedId && !canDetail ? <p className="t-sm muted">상세는 operator·commander만 볼 수 있습니다. 목록 요약만 보입니다.</p> : null}
        {isUnreadable ? <p className="error-msg" role="alert">명령 상세를 읽지 못했습니다</p> : null}
        {detail ? <DetailBody detail={detail} selectedId={selectedId} /> : null}
        {exportable.bundle && detail && detail.auditRecords.length > 0 ? <RecordPicker records={detail.auditRecords} pickedSeq={recordSeq} onPick={onPickRecord} /> : null}
        {hasExportState ? (
          <p className="t-xs muted" id="audit-export-state" role="status">
            {bundleChoice.ok ? `감사 기록 #${bundleChoice.target.record.seq}을 체크포인트 #${bundleChoice.target.checkpoint.no}에서 냅니다.` : bundleChoice.reason}
          </p>
        ) : null}
        <button className="btn btn-ghost btn-sm" type="button" onClick={onOpenExport} disabled={isExportBlocked} aria-describedby={hasExportState ? 'audit-export-state' : undefined} title={exportable.bundle ? undefined : exportable.reason}>
          검증 묶음 내보내기
        </button>
      </div>
    </section>
  );
}
