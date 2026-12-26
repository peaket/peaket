// SCR-047 ① 파트너 요청. 서버 글은 글자로만 그린다.
import { faultLabel, kindLabel, kst } from '../model/labels';
import { stateLabel, type DetailView } from '../model/live';

export function RequestFacts({ detail }: { detail: DetailView }) {
  return (
    <section className="widget" aria-labelledby="h-request">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-request">
          ① 파트너 요청
        </h2>
        <span className="badge badge-primary">{stateLabel(detail.status)}</span>
      </div>
      <div className="widget-body" style={{ gap: 10 }}>
        <dl className="kv">
          <dt>공연·회차</dt>
          <dd>{detail.title ?? detail.eventId}</dd>
          <dt>요청 종류</dt>
          <dd>
            {kindLabel(detail.kind)}
            {detail.newStartsAt ? ` · 바뀐 일시 ${kst(detail.newStartsAt)}` : ''}
          </dd>
          <dt>파트너 사유</dt>
          <dd>{detail.partnerReason ?? '—'}</dd>
          <dt>증빙 참조</dt>
          <dd>{detail.evidenceRef ?? '—'}</dd>
          <dt>귀책 의견(참고값)</dt>
          <dd>{faultLabel(detail.faultOpinion)}</dd>
          <dt>요청 시각</dt>
          <dd>{kst(detail.requestedAt)}</dd>
          <dt>판정자</dt>
          <dd>{detail.judgedBy ?? '아직 판정 전'}</dd>
        </dl>
      </div>
    </section>
  );
}
