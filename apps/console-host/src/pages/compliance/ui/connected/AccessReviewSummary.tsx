// SCR-032 접속기록 점검 탭의 '점검 보고 요약' 칸(F-03-9, C-T60, FR-064, internal-management-plan §4.5 '보고').
// 서버가 센 요약(openapi AccessReviewSummary)을 그리기만 한다. 읽기는 부모(ConnectedPage)가 점검을 고르거나 완료·종결한 뒤 한다.
// 사유·대상 계정 같은 원문은 응답에 없고 여기서도 그리지 않는다. 휴대폰도 같은 내용이다(읽기만).
import {
  actionRowText,
  openFindingText,
  ruleRowText,
  selfReviewDemoText,
  SUMMARY_ERROR_TEXT,
  summaryCountText,
  summaryHeadText,
  type AccessReviewSummaryView,
  type SummaryLoad,
} from '../../model/access-summary';

const TITLE = '점검 보고 요약';

export function AccessReviewSummary({ load }: { load: SummaryLoad }) {
  return (
    <section className="widget widget-body col" style={{ padding: 16, gap: 8 }} aria-label={TITLE}>
      <h2 className="t-sm fw-b">{TITLE}</h2>
      {load.kind === 'loading' ? (
        <p className="t-sm muted" role="status">
          점검 보고 요약을 불러오는 중…
        </p>
      ) : null}
      {load.kind === 'error' ? (
        <p className="t-sm" role="alert">
          {SUMMARY_ERROR_TEXT}
        </p>
      ) : null}
      {load.kind === 'ready' ? <SummaryBody summary={load.summary} /> : null}
    </section>
  );
}

function SummaryBody({ summary }: { summary: AccessReviewSummaryView }) {
  const selfLine = selfReviewDemoText(summary);
  return (
    <>
      <div className="row between wrap" style={{ gap: 6 }}>
        <span className="t-xs muted">{summaryHeadText(summary)}</span>
        <div className="row" style={{ gap: 4 }}>
          {summary.demo ? <span className="badge">데모 환경</span> : null}
          {selfLine ? <span className="badge badge-warning">자기 점검(시연)</span> : null}
        </div>
      </div>
      <p className="t-sm fw-b">{summaryCountText(summary)}</p>
      {selfLine ? <p className="t-sm">{selfLine}</p> : null}
      <SummaryList name="규칙별" empty="이상 건이 없습니다." items={summary.byRule.map((r) => ({ key: r.rule, text: ruleRowText(r) }))} />
      <SummaryList name="조치별" empty="종결한 건이 없습니다." items={summary.byAction.map((a) => ({ key: a.action, text: actionRowText(a) }))} />
      <SummaryList name="열린 건" empty="열린 건이 없습니다." items={summary.openFindings.map((f) => ({ key: f.findingId, text: openFindingText(f) }))} />
    </>
  );
}

/** 이름 붙은 목록 하나(규칙별·조치별·열린 건). 비면 목록 대신 빈 글을 보인다 */
function SummaryList({ name, empty, items }: { name: string; empty: string; items: readonly { key: string; text: string }[] }) {
  return (
    <div className="col" style={{ gap: 2 }}>
      <span className="t-xs fw-b">{name}</span>
      {items.length === 0 ? (
        <p className="t-xs muted">{empty}</p>
      ) : (
        <ul aria-label={name} className="t-sm" style={{ margin: 0, paddingLeft: 18 }}>
          {items.map((it) => (
            <li key={it.key}>{it.text}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
