'use client';
// SCR-021 5단계의 휠체어석 확인(FR-023). 서버는 저장된 좌석맵으로 수와 위치를 다시 센다.
import type { WheelchairSummary } from '@peaket/validation/seatmap-checks';
import { isShort, wheelchairText } from '../../model/wheelchair';
import { saleReviewFieldId, type SaleReviewForm, type ShortfallReason } from '../../model/sale-review-live';
import type { SaleReviewFormState } from '../../model/use-sale-review-form';

const SHORTFALL = [
  { value: 'RELAXED_STANDARD', label: '공연장이 완화된 기준을 승인받았습니다' },
  { value: 'RECOMMENDED_FACILITY', label: '공연장이 휠체어석 설치 권장 시설입니다' },
  { value: 'NOT_USED_THIS_SHOW', label: '무대 설치 등으로 이 공연에서 쓸 수 없는 휠체어석이 있습니다' },
  { value: 'OTHER', label: '기타(직접 입력)' },
] as const;

export function WheelchairSection({ summary, editor, disabled }: { /** 저장된 좌석맵에서 센 것. 세지 못했으면 null */ summary: WheelchairSummary | null; editor: SaleReviewFormState; disabled: boolean }) {
  const { change, hasIssue } = editor;
  const seating = editor.form.wheelchair;
  const changeSeating = (patch: Partial<SaleReviewForm['wheelchair']>) => change((f) => ({ ...f, wheelchair: { ...f.wheelchair, ...patch } }));
  return (
    <section className="card pad-lg col" style={{ gap: 14 }} aria-labelledby="sr-wheelchair">
      <div className="section-title">
        <h2 id="sr-wheelchair">휠체어석 확인</h2>
      </div>
      {summary ? <p className="t-sm num">{wheelchairText(summary)}</p> : null}
      <label className="check-row" htmlFor={saleReviewFieldId('wheelchair.confirmed')}>
        <input
          type="checkbox"
          id={saleReviewFieldId('wheelchair.confirmed')}
          checked={seating.confirmed}
          disabled={disabled}
          aria-invalid={hasIssue('wheelchair.confirmed') || undefined}
          onChange={(e) => changeSeating({ confirmed: e.target.checked })}
        />
        <span className="t-sm">휠체어석의 수와 위치를 공연장 좌석 배치도와 대조해 확인했습니다</span>
      </label>
      <div className="field">
        <label className="label" htmlFor={saleReviewFieldId('wheelchair.shortfallReason')}>
          기준보다 적은 이유 <span className="opt">{summary && isShort(summary) ? '(기준보다 적어 골라야 합니다)' : '(해당할 때)'}</span>
        </label>
        <select
          className={`input input-sm${hasIssue('wheelchair.shortfallReason') ? ' is-error' : ''}`}
          aria-invalid={hasIssue('wheelchair.shortfallReason') || undefined}
          id={saleReviewFieldId('wheelchair.shortfallReason')}
          value={seating.shortfallReason}
          disabled={disabled}
          onChange={(e) => changeSeating({ shortfallReason: e.target.value as ShortfallReason | '' })}
        >
          <option value="">해당 없음</option>
          {SHORTFALL.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>
      </div>
      <p className="hint">판매 승인에서 운영자가 이 확인과 이유를 봅니다.</p>
      {seating.shortfallReason === 'OTHER' ? (
        <div className="field">
          <label className="label" htmlFor={saleReviewFieldId('wheelchair.note')}>
            이유 <span className="opt">(필수)</span>
          </label>
          <textarea
            className={`textarea${hasIssue('wheelchair.note') ? ' is-error' : ''}`}
            id={saleReviewFieldId('wheelchair.note')}
            maxLength={500}
            value={seating.note}
            disabled={disabled}
            onChange={(e) => changeSeating({ note: e.target.value })}
          />
        </div>
      ) : null}
    </section>
  );
}
