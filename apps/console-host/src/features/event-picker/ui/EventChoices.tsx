// 회차 고르기의 찾기 칸과 목록. 고르기 창과 대시보드의 첫 화면이 함께 쓴다(ADR-0650)
import { useDeferredValue, useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { OpsEventItem } from '@peaket/api-client/model';
import { opsEventsQuery } from '@/shared/api/ops-events-query';
import { kstDateTime } from '@/shared/lib/kst';
import { eventPhaseOf, type EventPhase, extraOpenTextOf } from '../model/event-text';

const PHASE_BADGE: Record<EventPhase, string> = {
  '판매 중': 'badge badge-success',
  '판매 전': 'badge badge-primary',
  '공연 전': 'badge',
  '공연 시작 뒤': 'badge',
  연기됨: 'badge badge-warning',
  취소됨: 'badge badge-danger',
};

function EventChoice({ event, isSelected, onSelect }: { event: OpsEventItem; isSelected: boolean; onSelect(): void }) {
  const phase = eventPhaseOf(event, Date.now());
  const extraOpen = extraOpenTextOf(event, Date.now());
  return (
    <button className="event-choice" type="button" aria-pressed={isSelected} onClick={onSelect}>
      <span className="col" style={{ gap: 2, minWidth: 0 }}>
        <span className="t-sm fw-b">{event.title}</span>
        <span className="t-xs muted">
          공연 {kstDateTime(event.startsAt)} · 판매 시작 {kstDateTime(event.openAt)}
          {extraOpen ? ` · ${extraOpen}` : ''}
        </span>
        <span className="t-xs muted">{[event.placeName, event.promoterName].filter(Boolean).join(' · ')}</span>
      </span>
      <span className={PHASE_BADGE[phase]}>{phase}</span>
    </button>
  );
}

export function EventChoices({ selectedId, onSelect }: { selectedId: string | null; onSelect(event: OpsEventItem): void }) {
  const inputId = useId();
  const [text, setText] = useState('');
  const searched = useDeferredValue(text);
  const { data, isPending, isError, refetch } = useQuery(opsEventsQuery(searched));

  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="field">
        <label className="label" htmlFor={inputId}>
          공연 이름으로 찾기
        </label>
        <input id={inputId} className="input" type="search" maxLength={100} autoComplete="off" value={text} onChange={(e) => setText(e.target.value)} />
      </div>
      {isPending ? (
        <p className="t-sm muted" role="status">
          회차를 불러오는 중입니다…
        </p>
      ) : null}
      {isError ? (
        <div className="banner banner-danger" role="alert">
          <div className="banner-body">회차 목록을 불러오지 못했습니다.</div>
          <button className="btn btn-outline btn-sm" type="button" onClick={() => void refetch()}>
            다시 시도
          </button>
        </div>
      ) : null}
      {data && data.items.length === 0 ? (
        <p className="t-sm muted" role="status">
          {searched.trim() ? '이 이름의 회차가 없습니다. 판매 승인을 받은 회차만 나옵니다.' : '판매 승인을 받은 회차가 아직 없습니다.'}
        </p>
      ) : null}
      {data && data.items.length > 0 ? (
        <ul className="event-choices" aria-label="회차">
          {data.items.map((event) => (
            <li key={event.eventId}>
              <EventChoice event={event} isSelected={event.eventId === selectedId} onSelect={() => onSelect(event)} />
            </li>
          ))}
        </ul>
      ) : null}
      {data?.hasMore ? <p className="t-xs muted">지금과 가까운 회차부터 보입니다. 찾는 회차가 없으면 공연 이름을 더 적어 주세요.</p> : null}
    </div>
  );
}
