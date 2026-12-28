import { StaffName } from '@/features/staff-name';
import type { AppealPanel } from '../model/live';

/** 이의 심사 패널(d5 §7.6 '추가 검증 이의 상세'·'이의 반영 중·반영됨'·'이의 반영 실패'). 값과 글은 appealPanelOf가 만들고 여기서는 글자 노드로만 그린다 */
export function AppealReview({ panel }: { panel: AppealPanel }) {
  return (
    <section aria-labelledby="h-appeal" className="col" style={{ gap: 8 }}>
      <h3 className="t-sm fw-b" id="h-appeal">
        이의 심사
      </h3>
      {panel.banner ? (
        <div className="banner banner-danger" role="alert">
          <div className="banner-body">{panel.banner.text}</div>
        </div>
      ) : null}
      {panel.contentNotice ? (
        <p className="t-sm muted" role="status">
          {panel.contentNotice}
        </p>
      ) : null}
      {panel.text ? <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{panel.text}</p> : null}
      {panel.evidenceNotice ? (
        <p className="t-sm muted" role="status">
          {panel.evidenceNotice}
        </p>
      ) : null}
      <dl className="kv">
        {panel.fields.map((f) => (
          <div key={f.label} style={{ display: 'contents' }}>
            <dt>{f.label}</dt>
            <dd>{f.value}</dd>
          </div>
        ))}
      </dl>
      {panel.decision ? (
        <dl className="kv">
          <dt>결과</dt>
          <dd>{panel.decision.outcome}</dd>
          <dt>처리자</dt>
          <dd>
            <StaffName accountId={panel.decision.decidedBy} />
          </dd>
          <dt>처리 시각</dt>
          <dd>{panel.decision.decidedAt}</dd>
          {panel.decision.blockList ? (
            <>
              <dt>차단 목록 변화</dt>
              <dd>{panel.decision.blockList}</dd>
            </>
          ) : null}
        </dl>
      ) : null}
      {panel.rows.length > 0 ? (
        <ul className="col" style={{ gap: 4, listStyle: 'none', padding: 0, margin: 0 }} aria-label="결과 반영 호출">
          {panel.rows.map((r) => (
            <li key={r.call} className="row" style={{ gap: 8, justifyContent: 'space-between' }}>
              <span className="t-sm">{r.label}</span>
              <span className={`badge badge-${r.badge.tone}`}>{r.badge.label}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
