// SCR-031 고른 명령의 상세, 그 명령이 남긴 감사 기록, 검증 묶음으로 가는 단추(d5 §7.4). 서버 글은 텍스트 노드로만 그린다(ASVS 1.2.1).
import { CommandParams, commandTitleOf, dryRunView, DryRunPanel, paramRowsOf, roleLabel, stateLabel, stateTone } from '@/entities/command';
import { EventName } from '@/features/event-picker';
import { StaffName } from '@/features/staff-name';
import { kstExact } from '@/shared/lib/kst';
import type { AuditDetail, AuditRecordRef, BundleChoice } from '../../model/audit';

function DetailBody({ detail }: { detail: AuditDetail }) {
  const { approvals, delivery, dryRun } = detail;
  return (
    <>
      <div className="row between" style={{ gap: 8 }}>
        <h3 className="t-md fw-b">{commandTitleOf(detail)}</h3>
        <span className={`badge badge-${stateTone(detail.state)}`}>{stateLabel(detail.state)}</span>
      </div>
      <dl className="cmd-kv">
        <CommandParams rows={paramRowsOf(detail)} renderEvent={(id) => <EventName eventId={id} />} />
        <dt>사유</dt>
        <dd className="cmd-text">{detail.reason || '사유 없음'}</dd>
        <dt>요청</dt>
        <dd>
          {detail.requesterId ? (
            <>
              <StaffName accountId={detail.requesterId} /> ·{' '}
            </>
          ) : null}
          {roleLabel(detail.requesterRole || 'system')}
        </dd>
        <dt>접수</dt>
        <dd>{kstExact(detail.createdAt)}</dd>
        <dt>적용 확인</dt>
        <dd>
          {kstExact(detail.ackedAt)}
          {delivery ? ` · ${delivery.acked}/${delivery.target}` : ''}
        </dd>
        <dt>승인자</dt>
        <dd>
          {approvals.length === 0
            ? '—'
            : approvals.map((id, i) => (
                <span key={`${id}:${i}`}>
                  {i > 0 ? ', ' : ''}
                  <StaffName accountId={id} />
                </span>
              ))}
        </dd>
      </dl>
      {dryRun ? (
        <details className="cmd-preview">
          <summary className="t-sm fw-b">접수 때 본 미리보기</summary>
          <DryRunPanel view={dryRunView(dryRun)} />
        </details>
      ) : null}
    </>
  );
}

const recordText = ({ seq, label, createdAt }: AuditRecordRef): string => `#${seq} ${label} · ${kstExact(createdAt)}`;

/** 명령 하나가 남긴 여러 감사 기록 가운데 검증 묶음으로 낼 한 줄을 고른다(ADR-0612) */
function RecordPicker({ records, pickedSeq, onPick }: { records: readonly AuditRecordRef[]; pickedSeq: number | null; onPick(seq: number): void }) {
  return (
    <fieldset className="col" style={{ gap: 6, border: 0, margin: 0, padding: 0 }}>
      <legend className="label">검증 묶음으로 낼 감사 기록</legend>
      {records.map((r) => (
        <label className="check-row" key={r.seq} htmlFor={`audit-record-${r.seq}`}>
          <input className="rd" type="radio" name="audit-record" id={`audit-record-${r.seq}`} value={r.seq} checked={pickedSeq === r.seq} onChange={() => onPick(r.seq)} />
          <span className="t-sm">{recordText(r)}</span>
        </label>
      ))}
    </fieldset>
  );
}

function RecordList({ records }: { records: readonly AuditRecordRef[] }) {
  return (
    <div>
      <h4 className="label">이 명령의 감사 기록</h4>
      <ul className="cmd-facts">
        {records.map((r) => (
          <li key={r.seq}>{recordText(r)}</li>
        ))}
      </ul>
    </div>
  );
}

export interface AuditDetailPanelProps {
  selectedId: string | null;
  /** viewer는 상세를 부르지 않는다 */
  canDetail: boolean;
  detail: AuditDetail | null;
  isUnreadable: boolean;
  onRetry(): void;
  /** 좁은 화면에서 표 대신 상세만 보일 때 표로 돌아간다 */
  onBack: (() => void) | null;
  /** 검증 묶음으로 낼 감사 기록의 번호 */
  recordSeq: number | null;
  onPickRecord(seq: number): void;
  bundleChoice: BundleChoice;
  /** 이 사람·이 화면에서 검증 묶음을 낼 수 없는 까닭 */
  exportBlock: string | null;
  onOpenExport(): void;
}

export function AuditDetailPanel({ selectedId, canDetail, detail, isUnreadable, onRetry, onBack, recordSeq, onPickRecord, bundleChoice, exportBlock, onOpenExport }: AuditDetailPanelProps) {
  const hasRecords = detail !== null && detail.auditRecords.length > 0;
  const state = exportBlock ?? (bundleChoice.ok ? `감사 기록 #${bundleChoice.target.record.seq}을 체크포인트 #${bundleChoice.target.checkpoint.no}에서 냅니다.` : bundleChoice.reason);
  return (
    <section className="widget" aria-labelledby="audit-detail-h">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="audit-detail-h">
          기록 상세
        </h2>
        {onBack ? (
          <button className="actions btn btn-ghost btn-sm" type="button" onClick={onBack}>
            <i className="ic ic-arrow-left" aria-hidden="true" />
            목록으로
          </button>
        ) : null}
      </div>
      <div className="widget-body cmd-panel">
        {selectedId && !canDetail ? <p className="t-sm muted">상세는 operator·commander만 볼 수 있습니다. 목록 요약만 보입니다.</p> : null}
        {isUnreadable ? (
          <div className="banner banner-danger" role="alert">
            <div className="banner-body">명령 상세를 읽지 못했습니다</div>
            <button className="btn btn-outline btn-sm" type="button" onClick={onRetry}>
              다시 시도
            </button>
          </div>
        ) : null}
        {selectedId && canDetail && !detail && !isUnreadable ? (
          <p className="t-sm muted" role="status">
            상세를 불러오는 중…
          </p>
        ) : null}
        {detail ? <DetailBody detail={detail} /> : null}
        {hasRecords && exportBlock === null ? <RecordPicker records={detail.auditRecords} pickedSeq={recordSeq} onPick={onPickRecord} /> : null}
        {hasRecords && exportBlock !== null ? <RecordList records={detail.auditRecords} /> : null}
        <div className="cmd-decision">
          <p className="t-sm muted" id="audit-export-state" role="status">
            {state}
          </p>
          {exportBlock === null ? (
            <button className="btn btn-outline" type="button" style={{ alignSelf: 'flex-start' }} disabled={!bundleChoice.ok} aria-describedby="audit-export-state" onClick={onOpenExport}>
              검증 묶음 내보내기
            </button>
          ) : null}
        </div>
      </div>
    </section>
  );
}
