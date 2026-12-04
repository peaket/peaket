// SCR-045 문의 건 상세의 '문의 기록' 패널(F-06-5 K4, d5 §7.6 '[우·문의] 문의 기록(시간 순)').
// props만으로 그린다(record = model/inquiry-record.ts inquiryRecordOf의 결과, onReload = 상세 다시 읽기).
// 서버 글(작성자·본문)은 글자 노드로만 그린다. 문의가 이어진 건이 아니면 아무것도 그리지 않는다.
import type { InquiryRecord } from '../model/inquiry-record';

export function InquiryRecordPanel({ record, onReload }: { record: InquiryRecord; onReload: () => void }) {
  if (record.state === 'none') return null;
  return (
    <section aria-labelledby="h-inquiry-record" className="col" style={{ gap: 8 }}>
      <h3 className="t-sm fw-b" id="h-inquiry-record">
        문의 기록
      </h3>
      {record.state === 'unavailable' ? (
        <div className="banner banner-warning" role="alert">
          <div className="banner-body">
            문의 기록을 불러오지 못했습니다.{' '}
            <button className="btn btn-outline btn-sm" type="button" onClick={onReload}>
              다시 불러오기
            </button>
          </div>
        </div>
      ) : record.messages.length === 0 ? (
        <p className="t-sm muted" role="status">
          문의 기록이 없습니다
        </p>
      ) : (
        <ol className="col" style={{ gap: 12, listStyle: 'none', margin: 0, padding: 0 }}>
          {record.messages.map((m) => (
            <li key={m.id} className="col" style={{ gap: 4 }}>
              <p className="row wrap t-xs muted" style={{ gap: '4px 8px' }}>
                <strong className="fw-b">{m.author}</strong>
                <span className="badge badge-outline">{m.kindLabel}</span>
                <span>{m.at}</span>
              </p>
              <p className="t-sm" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                {m.body}
              </p>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
