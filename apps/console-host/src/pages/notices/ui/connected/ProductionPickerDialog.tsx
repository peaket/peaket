// 홈에 실을 공연 고르기(SCR-068 [홈 구성], d5 §7.16 '판매 승인된 공연만 고르기'). 목록을 이미 다 읽었으므로 화면에서 거른다.
import { useId, useState } from 'react';
import { Overlay } from '@/shared/ui/Overlay';
import type { ApprovedProduction } from '../../model/home-layout';

/** 한 번에 그리는 공연 수. 더 있으면 이름을 적어 좁힌다 */
const SHOWN_MAX = 50;

export interface ProductionPickerDialogProps {
  productions: readonly ApprovedProduction[];
  /** 이미 고른 공연. 다시 고를 수 없다 */
  chosenIds: readonly string[];
  onSelect(productionId: string): void;
  onClose(): void;
}

export function ProductionPickerDialog({ productions, chosenIds, onSelect, onClose }: ProductionPickerDialogProps) {
  const titleId = useId();
  const inputId = useId();
  const [text, setText] = useState('');
  const wanted = text.trim().toLowerCase();
  const found = productions.filter((p) => `${p.title} ${p.promoterName}`.toLowerCase().includes(wanted));
  return (
    <Overlay onClose={onClose}>
      <section className="dialog event-picker" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 className="dialog-title" id={titleId}>
          공연 고르기
        </h2>
        <div className="field">
          <label className="label" htmlFor={inputId}>
            공연이나 파트너 이름으로 찾기
          </label>
          <input id={inputId} className="input" type="search" autoComplete="off" value={text} onChange={(e) => setText(e.target.value)} />
        </div>
        {found.length === 0 ? (
          <p className="t-sm muted" role="status">
            {wanted ? '이 이름의 공연이 없습니다. 판매 승인된 공연만 나옵니다.' : '판매 승인된 공연이 아직 없습니다.'}
          </p>
        ) : null}
        <ul className="event-choices" aria-label="판매 승인된 공연">
          {found.slice(0, SHOWN_MAX).map((p) => {
            const isChosen = chosenIds.includes(p.productionId);
            return (
              <li key={p.productionId}>
                <button className="event-choice" type="button" aria-pressed={isChosen} disabled={isChosen} onClick={() => onSelect(p.productionId)}>
                  <span className="col" style={{ gap: 2, minWidth: 0 }}>
                    <span className="t-sm fw-b">{p.title}</span>
                    <span className="t-xs muted">{p.promoterName}</span>
                  </span>
                  {isChosen ? <span className="badge">고름</span> : null}
                </button>
              </li>
            );
          })}
        </ul>
        {found.length > SHOWN_MAX ? <p className="t-xs muted">공연 {found.length}개 가운데 {SHOWN_MAX}개만 보입니다. 이름을 더 적어 주세요.</p> : null}
        <div className="dialog-actions">
          <button className="btn btn-outline" type="button" onClick={onClose}>
            닫기
          </button>
        </div>
      </section>
    </Overlay>
  );
}
