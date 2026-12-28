// SCR-045 CS 처리함 상세의 남용 표시·남용 제한 소명 패널(F-06-4-console, R-T13 ①⑤, GAT-310).
// 정본: docs/design/d5-screen-blueprint.md §7.6 '남용 표시'·'소명' 행, ADR-0422 결정 4.
// panel(model/abuse-flag.ts의 abuseFlagPanelOf·abuseAppealPanelOf 결과)만 받아 링크·안내·역할 문구를 글자 노드로 그린다.
// 이 패널은 배정·진행·해결 단추를 만들지 않는다(시스템 관리 종류). 서버 글은 글자 노드로만 그린다.
import { Link } from 'react-router';
import type { AbusePanel } from '../model/abuse-flag';
import { targetText } from '../model/case-text';

export function AbuseFlagPanel({ panel }: { panel: AbusePanel }) {
  return (
    <section aria-labelledby="h-abuse-flag" className="col" style={{ gap: 8 }}>
      <h3 className="t-sm fw-b" id="h-abuse-flag">
        {panel.heading}
      </h3>
      {panel.category ? (
        <dl className="kv">
          <dt>사유 범주</dt>
          <dd>{panel.category}</dd>
        </dl>
      ) : null}
      <p className="t-sm muted">{panel.guide}</p>
      <dl className="kv">
        <dt>대상</dt>
        <dd>
          {targetText({ kind: panel.kind, category: '', targetRef: panel.targetRef })}
          {panel.fanHref ? (
            <>
              {' '}
              <Link to={panel.fanHref}>팬 조회</Link>
            </>
          ) : null}
        </dd>
        {panel.fields?.map((f) => (
          <div key={f.label} style={{ display: 'contents' }}>
            <dt>{f.label}</dt>
            <dd>{f.value}</dd>
          </div>
        ))}
        <dt>기한</dt>
        <dd>{panel.dueText}</dd>
      </dl>
      <p>
        <Link to={panel.approvalHref}>{panel.approvalLabel}</Link>
      </p>
      {panel.roleNote ? (
        <p className="t-sm muted" role="note">
          {panel.roleNote}
        </p>
      ) : null}
    </section>
  );
}
