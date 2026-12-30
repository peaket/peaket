'use client';
// 구역을 고르고 그 구역의 빈 좌석을 고른다. 구역을 옮겨도 앞에서 고른 좌석은 남는다.
import { useState } from 'react';
import { Field } from '@peaket/ds/Field';
import { Select } from '@peaket/ds/Select';
import type { ReservableSeat, ReservedSeatBoardSectionsItem } from '@peaket/api-client/model';
import { useQuery } from '@tanstack/react-query';
import { reservableSeatsQuery } from '@/shared/api/queries/reserved-seats';
import { asyncReadOf, ErrorCard, LoadingCard } from '@/shared/ui/Async';

export interface SeatPickerProps {
  eventId: string;
  sections: readonly ReservedSeatBoardSectionsItem[];
  picked: readonly ReservableSeat[];
  onChange: (picked: readonly ReservableSeat[]) => void;
}

/** 앞으로 늘 수 있는 값이라 모르는 상태는 고를 수 없는 좌석으로 본다 */
const isFree = (seat: ReservableSeat): boolean => seat.state === 'FREE';
const STATE_LABEL: Readonly<Record<string, string>> = { RESERVED: '이미 유보함' };

export function SeatPicker({ eventId, sections, picked, onChange }: SeatPickerProps) {
  const [sectionId, setSectionId] = useState(sections[0]?.sectionId ?? '');
  const [words, setWords] = useState('');
  const seats = asyncReadOf(useQuery({ ...reservableSeatsQuery(eventId, sectionId), enabled: sectionId !== '' }));
  const shown = (seats.data ?? []).filter((s) => s.seatLabel.includes(words.trim()));
  const freeShown = shown.filter(isFree);
  const pickedIds = new Set(picked.map((s) => s.seatId));

  const without = (removed: readonly ReservableSeat[]) => picked.filter((p) => !removed.some((r) => r.seatId === p.seatId));
  const toggle = (seat: ReservableSeat, isPicked: boolean) => onChange(isPicked ? [...picked, seat] : without([seat]));

  return (
    <fieldset className="col" style={{ gap: 10, border: 0, padding: 0, margin: 0 }}>
      <legend className="sr-only">유보할 좌석</legend>
      <div className="grid gap-3 md:grid-cols-2">
        <Select id="rs-section" label="구역" value={sectionId} options={sections.map((s) => ({ value: s.sectionId, label: s.name }))} onChange={(e) => setSectionId(e.target.value)} />
        <Field id="rs-seat-words" label="좌석 이름으로 찾기" optional>
          <input className="input" id="rs-seat-words" value={words} placeholder="예: 3열" onChange={(e) => setWords(e.target.value)} />
        </Field>
      </div>
      {seats.status === 'loading' ? <LoadingCard label="좌석을 불러오는 중입니다" /> : null}
      {seats.status === 'error' ? <ErrorCard title="좌석을 불러오지 못했습니다" error={seats.error} onRetry={seats.reload} fallback="잠시 뒤 다시 불러와 주세요." /> : null}
      {seats.status === 'ready' ? (
        <>
          <div className="row between wrap" style={{ gap: 8 }}>
            <span className="t-sm muted">
              빈 좌석 {freeShown.length}석 · 고른 좌석 {picked.length}석
            </span>
            <span className="row" style={{ gap: 8 }}>
              <button className="btn btn-ghost btn-sm" type="button" disabled={freeShown.length === 0} onClick={() => onChange([...without(freeShown), ...freeShown])}>
                보이는 빈 좌석 모두 고르기
              </button>
              <button className="btn btn-ghost btn-sm" type="button" disabled={picked.length === 0} onClick={() => onChange([])}>
                고른 좌석 비우기
              </button>
            </span>
          </div>
          <ul className="col" aria-label="구역의 좌석" style={{ gap: 6, maxHeight: 240, overflowY: 'auto' }}>
            {shown.map((s) => (
              <li key={s.seatId}>
                <label className="row t-sm" style={{ gap: 8 }}>
                  <input type="checkbox" checked={pickedIds.has(s.seatId)} disabled={!isFree(s) && !pickedIds.has(s.seatId)} onChange={(e) => toggle(s, e.target.checked)} />
                  <span>{s.seatLabel}</span>
                  <span className="muted">
                    {s.tierName}
                    {isFree(s) ? '' : ` · ${STATE_LABEL[s.state] ?? '팔렸거나 다른 사람이 잡음'}`}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </fieldset>
  );
}
