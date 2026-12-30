// SCR-032 통보 상세(FR-033, d5 §7.5). props만으로 그리고, 칸 가림(view SUMMARY)과 막힘·휴대폰을 화면에 반영한다.
// 문서 목록에는 공문 원본과 조치 결과서(TAKEDOWN_REPORT, LCH-160 ADR-0400)가 함께 오고, [결과서 다시 만들기]는 차단·철회한 통보에서 켠다.
// 노출 차단과 철회 복원의 사유는 확인 창(ConfirmDialog)이 받는다. 여기서는 창을 열기만 한다.
import { BigScreenNote } from '@/features/screen-access';
import { kstDateTime, kstExact } from '@/shared/lib/kst';
import { actionAvailability, complianceStatusLabel, deadlineView, documentRows, listViewOf, REQUESTER_LABELS, type ComplianceLayout, type ComplianceRole, type DocumentRow } from '../../model/compliance';
import { text } from '../../model/raw-values';
import { DocumentList, OriginalUpload } from './DocumentList';

const LETTER_ONLY = [{ value: 'OFFICIAL_LETTER', label: '공문 원본' }] as const;
const STATUS_BADGES: Readonly<Record<string, string>> = { OPEN: ' badge-warning', TAKEN_DOWN: ' badge-success' };

export interface NoticePanelProps {
  role: ComplianceRole;
  layout: ComplianceLayout;
  notice: Record<string, unknown>;
  nowMs: number;
  busy: boolean;
  downloadingId?: string | null;
  onDownload(doc: DocumentRow): void;
  onTakedown(): void;
  onWithdraw(): void;
  onUpload(file: File): void;
  /** 조치 결과서 다시 만들기(POST …/notices/{noticeId}/action-reports) */
  onRegenerateReport(): void;
}

/** 처리를 마친 통보의 한 줄. 기한을 넘겨 처리했으면 그 사실을 남긴다 */
function handledText(notice: Record<string, unknown>): string {
  const dueAt = Date.parse(text(notice.dueAt));
  const takenDownAt = text(notice.takenDownAt);
  if (!takenDownAt) return '처리를 마친 통보입니다';
  const isLate = Date.parse(takenDownAt) > dueAt;
  const withdrawn = text(notice.withdrawnAt) ? ` 통보가 철회되어 ${kstExact(text(notice.withdrawnAt))}에 노출을 되살렸습니다.` : '';
  return `${kstExact(takenDownAt)}에 노출을 차단했습니다${isLate ? '(처리 기한을 넘겼습니다)' : ''}.${withdrawn}`;
}

function DeadlineBanner({ notice, nowMs }: { notice: Record<string, unknown>; nowMs: number }) {
  if (text(notice.status) !== 'OPEN') {
    return (
      <div className="banner banner-info" role="status">
        <div className="banner-body">{handledText(notice)}</div>
      </div>
    );
  }
  const due = deadlineView(text(notice.dueAt), nowMs);
  const isUrgent = due.tone === 'danger' || due.tone === 'overdue';
  const tone = isUrgent ? 'banner-danger' : due.tone === 'warn' ? 'banner-warning' : 'banner-info';
  // 요약만 받는 역할의 응답에는 24시간·10시간 구분이 없다. 모르는 것을 24시간이라고 적지 않는다
  const LIMITS: Readonly<Record<string, string>> = { H10: '10시간(고시) · ', H24: '24시간 · ' };
  return (
    <div className={`banner ${tone}`} role="status">
      <div className="banner-body">
        처리 기한 {LIMITS[text(notice.deadline)] ?? ''}
        {kstDateTime(text(notice.dueAt))} · {due.text}
        {isUrgent ? ' · 먼저 처리해 주세요' : ''}
      </div>
    </div>
  );
}

export function NoticePanel({ role, layout, notice, nowMs, busy, downloadingId, onDownload, onTakedown, onWithdraw, onUpload, onRegenerateReport }: NoticePanelProps) {
  const view = listViewOf(notice);
  const isSummary = view === 'SUMMARY';
  const can = actionAvailability({ role, tab: 'requests', layout, view, detail: notice });
  const status = text(notice.status);
  const isPhone = layout === 'phone';
  const reviewIds = Array.isArray(notice.reviewIds) ? notice.reviewIds.map(String) : [];
  const documents = documentRows(notice.documents);
  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="row between wrap" style={{ gap: 8 }}>
        <div className="col" style={{ gap: 2 }}>
          <h3 className="t-md fw-b">{text(notice.agencyName) || '기관 이름 없음'}</h3>
          <span className="t-xs muted">
            게시물 통보 · {REQUESTER_LABELS[text(notice.requester)] ?? '기관 종류 확인 필요'}
            {text(notice.receivedAt) ? ` · 접수 ${kstExact(text(notice.receivedAt))}` : ''}
          </span>
        </div>
        <span className={`badge${STATUS_BADGES[status] ?? ''}`}>{complianceStatusLabel('notice', status)}</span>
      </div>
      <DeadlineBanner notice={notice} nowMs={nowMs} />
      {isSummary ? (
        <p className="t-sm muted">건 요약만 보이는 역할입니다. 대상 게시물·통보 내용·문서는 표시하지 않습니다.</p>
      ) : (
        <>
          <p className="t-sm legal-prose">{text(notice.summary) || '통보 요약 없음'}</p>
          <section className="legal-section" aria-labelledby="notice-posts-h">
            <h4 className="t-sm fw-b" id="notice-posts-h">
              대상 게시물 {reviewIds.length}개
            </h4>
            {reviewIds.length === 0 ? <p className="t-sm muted">게시물 ID가 없습니다.</p> : null}
            <ul className="legal-ids mono t-xs">
              {reviewIds.map((id) => (
                <li key={id}>{id}</li>
              ))}
            </ul>
            {typeof notice.sameContentHidden === 'number' ? (
              <p className="t-sm">
                같은 내용이라 저절로 숨긴 글 <strong>{notice.sameContentHidden.toLocaleString('ko-KR')}개</strong>
              </p>
            ) : null}
            <p className="hint">통보가 정식으로 철회되면 통보 단위로 되살립니다. 이 통보로 가린 게시물과 같은 내용으로 자동 숨긴 글을 함께 되살립니다.</p>
            {isPhone ? null : (
              <div className="row wrap" style={{ gap: 8 }}>
                {status === 'OPEN' ? (
                  <button className="btn btn-danger" type="button" disabled={!can.takedown.enabled || busy} onClick={onTakedown}>
                    노출 차단
                  </button>
                ) : null}
                {status === 'TAKEN_DOWN' ? (
                  <button className="btn btn-outline" type="button" disabled={!can.withdraw.enabled || busy} onClick={onWithdraw}>
                    통보 철회로 복원하기
                  </button>
                ) : null}
              </div>
            )}
          </section>
          <section className="legal-section" aria-labelledby="notice-docs-h">
            <h4 className="t-sm fw-b" id="notice-docs-h">
              공문 원본·조치 결과서
            </h4>
            {documents.length === 0 ? <p className="t-sm muted">올린 원본이 없습니다.</p> : null}
            <DocumentList documents={documents} downloadingId={downloadingId} onDownload={onDownload} />
            {isPhone ? null : (
              <>
                <div className="row wrap" style={{ gap: 8 }}>
                  <button className="btn btn-outline btn-sm" type="button" disabled={!can.regenerateReport.enabled || busy} onClick={onRegenerateReport}>
                    결과서 다시 만들기
                  </button>
                  <span className="hint">{can.regenerateReport.reason ?? '차단 뒤 같은 내용으로 자동 숨긴 글이 생기면 결과서를 다시 만들어 싣습니다.'}</span>
                </div>
                {can.upload.enabled ? <OriginalUpload kinds={LETTER_ONLY} busy={busy} onUpload={(_, file) => onUpload(file)} /> : null}
              </>
            )}
          </section>
          {isPhone ? <BigScreenNote what="노출 차단·복원과 원본 올리기" /> : null}
        </>
      )}
    </div>
  );
}
