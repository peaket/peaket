// SCR-047 ① 요청. 서버 글은 글자로만 그린다.
import { StaffName } from '@/features/staff-name';
import { kstDateTime } from '@/shared/lib/kst';
import { countOf, faultLabel, kindLabel } from '../model/labels';
import { stateLabel, type DetailView } from '../model/live';

export function JudgeName({ detail }: { detail: DetailView }) {
  if (detail.judgedBy) return detail.judgedBy;
  return detail.judgedById ? <StaffName accountId={detail.judgedById} /> : '아직 판정 전';
}

export function RequestFacts({ detail }: { detail: DetailView }) {
  return (
    <section className="widget" aria-labelledby="h-request">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-request">
          ① {detail.isByCommander ? '회차 취소 요청' : '파트너 요청'}
        </h2>
        <span className="badge badge-primary">{stateLabel(detail.status)}</span>
      </div>
      <div className="widget-body" style={{ gap: 12 }}>
        <div className="col" style={{ gap: 2 }}>
          <h3 className="t-md fw-b">{detail.title ?? '공연 이름을 읽지 못했습니다'}</h3>
          <p className="t-sm muted">{detail.startsAt ? `${kstDateTime(detail.startsAt)} 회차` : '회차 시각을 읽지 못했습니다'}</p>
        </div>
        {detail.rejectionReason ? (
          <div className="banner banner-warning" role="status">
            <div className="banner-body">
              <span className="banner-title">{detail.status === 'REJECTED' ? '요청을 반려한 사유' : '확정을 반려한 사유. 다시 판정해 주세요'}</span>
              {detail.rejectionReason}
            </div>
          </div>
        ) : null}
        <dl className="kv cs-cancel-facts">
          <dt>요청 종류</dt>
          <dd>
            {kindLabel(detail.kind)}
            {detail.newStartsAt ? ` · 바뀐 일시 ${kstDateTime(detail.newStartsAt)}` : ''}
          </dd>
          <dt>{detail.isByCommander ? '요청 사유(commander)' : '파트너 사유'}</dt>
          <dd>{detail.partnerReason ?? '—'}</dd>
          {detail.isByCommander ? null : (
            <>
              <dt>증빙 참조</dt>
              <dd>{detail.evidenceRef ?? '—'}</dd>
              <dt>귀책 의견(참고값)</dt>
              <dd>{faultLabel(detail.faultOpinion)}</dd>
            </>
          )}
          <dt>요청 시각</dt>
          <dd>{kstDateTime(detail.requestedAt)}</dd>
          <dt>판정자</dt>
          <dd>
            <JudgeName detail={detail} />
          </dd>
          {detail.postponement ? (
            <>
              <dt>환급 신청</dt>
              <dd>{countOf(detail.postponement.applications)}</dd>
              <dt>환급 신청 기한</dt>
              <dd>{kstDateTime(detail.postponement.deadlineAt)}</dd>
            </>
          ) : null}
        </dl>
      </div>
    </section>
  );
}
