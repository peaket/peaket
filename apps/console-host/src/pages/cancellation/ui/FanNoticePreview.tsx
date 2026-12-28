// SCR-047 팬 통지 문안 미리보기(d5 §7.8 그림, §9.3).
import { useState } from 'react';
import { fanNoticeOf, type FanAudience } from '../model/fan-notice';
import type { DetailView } from '../model/live';

const AUDIENCES: readonly { value: FanAudience; label: string }[] = [
  { value: 'PAYER', label: '결제하신 분' },
  { value: 'HOLDER', label: '양도받은 분' },
];

export function FanNoticePreview({ detail, fault, reason }: { detail: DetailView; fault: DetailView['fault']; reason: string }) {
  const [audience, setAudience] = useState<FanAudience>('PAYER');
  const { kind, title, startsAt, newStartsAt } = detail;
  const notice = fanNoticeOf({ kind, title, startsAt, newStartsAt, fault, reason }, audience);
  return (
    <details className="cs-cancel-letter">
      <summary className="t-sm fw-b">통지 문안 미리보기</summary>
      <div className="col" style={{ gap: 8 }}>
        <div className="seg" role="group" aria-label="받는 분">
          {AUDIENCES.map((a) => (
            <button key={a.value} className="seg-item" type="button" aria-pressed={audience === a.value} onClick={() => setAudience(a.value)}>
              {a.label}
            </button>
          ))}
        </div>
        <strong className="t-sm">{notice.subject}</strong>
        {notice.paragraphs.map((p) => (
          <p className="t-sm" key={p}>
            {p}
          </p>
        ))}
        <p className="t-xs muted">장소·매수·금액과 판매자 고지는 보낼 때 받는 분마다 채워집니다.</p>
      </div>
    </details>
  );
}
