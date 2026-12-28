// SCR-045 현장 확인 건의 대조 자료와 [남용 표시로 넘기기](GAT-310, R-T56 ②⑨, ADR-0532), 예외 통과 사후 검토 건의 대조 자료(O-T34 ⑬).
// 값과 글은 model/entry-review.ts가 만든다. 서버 글은 글자 노드로만 그린다.
import { useId, useState } from 'react';
import { Link } from 'react-router';
import type { CaseView } from '../model/live';
import { OVERRIDE_REVIEW_LABELS, handoverOfferOf, handoverReasonIssue, type EntryReviewEvidence, type EntryReviewView } from '../model/entry-review';

interface EntryReviewPanelProps {
  view: EntryReviewView;
  c: CaseView;
  role: string;
  /** 휴대폰은 보기만 한다 */
  isPhone: boolean;
  busy: boolean;
  onReload(): void;
  onHandover(reason: string): void;
}

export function EntryReviewPanel({ view, c, role, isPhone, busy, onReload, onHandover }: EntryReviewPanelProps) {
  const offer = isPhone ? null : handoverOfferOf(view, c, role);
  return (
    <section aria-labelledby="h-entry-review" className="col" style={{ gap: 10 }}>
      <h3 className="t-sm fw-b" id="h-entry-review">
        입장·키 기록 대조
      </h3>
      {view.handover ? (
        <div className="banner banner-info" role="status">
          <div className="banner-body">
            {view.handover.closed ? '남용 표시로 넘긴 건입니다. 남용 표시 건은 닫혔습니다.' : '남용 표시로 넘겼습니다. 아직 예매는 제한되지 않았고, CS 책임자가 확인해야 제한됩니다.'}{' '}
            <Link to={`/cs/inbox/${view.handover.caseId}`}>남용 표시 건 열기</Link>
          </div>
        </div>
      ) : null}
      <EvidenceOrNotice view={view} onReload={onReload} />
      {offer ? (
        <>
          <p className="t-sm muted">되팔기 정황(키 공유, QR 중계)이 있으면 남용 표시로 넘깁니다. 정황이 없으면 결과 메모에 '확인 불가'를 적고 해결로 닫습니다.</p>
          {offer.note ? (
            <p className="t-sm muted" role="note">
              {offer.note}
            </p>
          ) : null}
          {offer.can ? <HandoverForm busy={busy} onHandover={onHandover} /> : null}
        </>
      ) : null}
    </section>
  );
}

/** 예외 통과의 사후 검토 건. 결과는 아래 결과 메모 칸의 [정상으로 닫기]·[부적정으로 닫기]가 적는다 */
export function OverrideReviewPanel({ view, isOpen, onReload }: { view: EntryReviewView; isOpen: boolean; onReload(): void }) {
  const [only, ...others] = view.overrideResults ?? [];
  const isRecorded = only !== undefined && others.length === 0;
  return (
    <section aria-labelledby="h-override-review" className="col" style={{ gap: 10 }}>
      <h3 className="t-sm fw-b" id="h-override-review">
        예외 통과 기록
      </h3>
      <EvidenceOrNotice view={view} onReload={onReload} />
      {isOpen && isRecorded ? (
        <p className="t-sm" role="note">
          이미 &apos;{OVERRIDE_REVIEW_LABELS[only]}&apos;으로 기록했지만 건이 닫히지 않았습니다. 같은 결과로 닫아 주세요.
        </p>
      ) : null}
      {isOpen && !isRecorded && view.evidence ? (
        <p className="t-sm muted">까닭과 메모가 스캔 기록, 표의 상태와 맞으면 &apos;정상&apos;, 맞지 않으면 &apos;부적정&apos;입니다. 결과는 현장 책임자와 파트너 화면에 보이고 되돌릴 수 없습니다.</p>
      ) : null}
    </section>
  );
}

function EvidenceOrNotice({ view, onReload }: { view: EntryReviewView; onReload(): void }) {
  return (
    <>
      {view.notice ? (
        <div className="banner banner-warning" role="alert">
          <div className="banner-body">
            {view.notice}{' '}
            <button className="btn btn-outline btn-sm" type="button" onClick={onReload}>
              다시 불러오기
            </button>
          </div>
        </div>
      ) : null}
      {view.evidence ? <Evidence e={view.evidence} /> : null}
    </>
  );
}

function HandoverForm({ busy, onHandover }: { busy: boolean; onHandover(reason: string): void }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [issue, setIssue] = useState<string | null>(null);
  const issueId = useId();
  if (!open) {
    return (
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <button className="btn btn-outline" type="button" disabled={busy} onClick={() => setOpen(true)}>
          남용 표시로 넘기기
        </button>
      </div>
    );
  }
  const submit = () => {
    const found = handoverReasonIssue(reason);
    setIssue(found);
    if (!found) onHandover(reason.trim());
  };
  return (
    <div className="col" style={{ gap: 8 }} role="group" aria-label="남용 표시로 넘기기">
      <label className="field">
        <span className="label">넘기는 까닭(필수, 1,000자까지. 이름·연락처는 적지 않습니다)</span>
        <textarea
          className="textarea"
          rows={3}
          value={reason}
          autoFocus
          autoComplete="off"
          aria-invalid={issue ? 'true' : undefined}
          aria-describedby={issue ? issueId : undefined}
          onChange={(e) => setReason(e.target.value)}
        />
      </label>
      {issue ? (
        <p className="t-sm" role="alert" id={issueId}>
          {issue}
        </p>
      ) : null}
      <p className="t-sm muted">넘기면 이 건은 해결로 닫히고 되돌릴 수 없습니다. 예매 제한은 CS 책임자가 확인한 뒤에 걸립니다.</p>
      <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}>
        <button className="btn btn-outline" type="button" disabled={busy} onClick={() => setOpen(false)}>
          취소
        </button>
        <button className="btn btn-primary" type="button" disabled={busy} onClick={submit}>
          {busy ? '넘기는 중…' : '넘기기'}
        </button>
      </div>
    </div>
  );
}

function Evidence({ e }: { e: EntryReviewEvidence }) {
  return (
    <>
      {e.changedNotice ? (
        <p className="t-sm" role="note">
          {e.changedNotice}
        </p>
      ) : null}
      <dl className="kv">
        {e.facts.map((f) => (
          <div key={f.label} style={{ display: 'contents' }}>
            <dt>{f.label}</dt>
            <dd style={{ overflowWrap: 'anywhere' }}>{f.value}</dd>
          </div>
        ))}
        {e.accountId ? (
          <>
            <dt>대상 계정</dt>
            <dd>
              계정 …{e.accountId.slice(-6)} <Link to={`/customers/${e.accountId}`}>팬 조회</Link>
            </dd>
          </>
        ) : null}
      </dl>
      <History
        caption="스캔 기록"
        empty="스캔 기록이 없습니다"
        heads={['시각', '구역', '방식', '판정', '쓴 키']}
        rows={e.scans.map((s) => [s.inFlag ? `${s.at} (이상 표시)` : s.at, s.zone, s.how, s.result, s.key])}
      />
      <History caption="입장 키" empty="등록한 입장 키가 없습니다" heads={['키', '까닭', '등록', '폐기', '등록한 계정']} rows={e.keys.map((k) => [k.name, k.reason, k.registeredAt, k.revokedAt, k.owner])} />
      <History caption="양도 요청" empty="양도 요청이 없습니다" heads={['결과', '요청', '정해진 때']} rows={e.transfers.map((t) => [t.status, t.createdAt, t.decidedAt])} />
    </>
  );
}

/** 이력 표 하나. 줄은 시각 차례로 고정이라 차례를 열쇠로 쓴다 */
function History({ caption, empty, heads, rows }: { caption: string; empty: string; heads: string[]; rows: string[][] }) {
  return (
    <div className="col" style={{ gap: 4 }}>
      <h4 className="t-xs fw-b">{caption}</h4>
      {rows.length === 0 ? (
        <p className="t-xs muted">{empty}</p>
      ) : (
        <div className="table-wrap" tabIndex={0} role="region" aria-label={caption}>
          <table className="table dense">
            <thead>
              <tr>
                {heads.map((h) => (
                  <th key={h} scope="col">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((cells, i) => (
                <tr key={i}>
                  {cells.map((v, j) => (
                    <td key={heads[j]} className="t-xs">
                      {v}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** 남용 표시 건: 이 표시로 넘어온 현장 확인 건 */
export function HandedOverFrom({ items }: { items: { caseId: string; label: string; note: string; at: string }[] }) {
  if (items.length === 0) return null;
  return (
    <section aria-labelledby="h-handed-over" className="col" style={{ gap: 6 }}>
      <h3 className="t-sm fw-b" id="h-handed-over">
        넘어온 현장 확인 건
      </h3>
      <ul className="col" style={{ gap: 6, paddingLeft: 16 }}>
        {items.map((f) => (
          <li key={f.caseId} className="t-sm" style={{ overflowWrap: 'anywhere' }}>
            <Link to={`/cs/inbox/${f.caseId}`}>{f.label}</Link> <span className="t-xs muted">{f.at}</span>
            <br />
            {f.note}
          </li>
        ))}
      </ul>
    </section>
  );
}
