'use client';
// 겹쳐 볼 지난 회차 고르기: 내 공연을 고르고 그 공연의 회차를 고른다. 누르기 전에는 공연 목록을 읽지 않는다.
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { approvedProductionsQuery, productionQuery } from '@/shared/api/queries/productions';
import { kstStamp } from '@/shared/lib/kst';
import { useNowMs } from '@/shared/lib/use-now-ms';
import { pastRoundsOf } from '../../../model/rounds';

export interface PastRound {
  eventId: string;
  label: string;
}

export interface PastRoundPickerProps {
  eventId: string;
  productionId: string;
  chosen: PastRound | null;
  onChoose(round: PastRound | null): void;
}

type PickersProps = PastRoundPickerProps;

const CLOCK_MS = 60_000;

function Pickers({ eventId, productionId, chosen, onChoose }: PickersProps) {
  const nowMs = useNowMs(CLOCK_MS);
  const [from, setFrom] = useState(productionId);
  const productions = useQuery(approvedProductionsQuery);
  const detail = useQuery(productionQuery(from));
  const rounds = pastRoundsOf(detail.data?.events ?? [], eventId, nowMs);
  const others = productions.data?.items.filter((p) => p.productionId !== productionId) ?? [];
  return (
    <div className="flex flex-col gap-3 md:flex-row">
      <label className="field md:w-[280px]">
        <span className="label">공연</span>
        <select
          className="input"
          value={from}
          onChange={(e) => {
            setFrom(e.target.value);
            onChoose(null);
          }}
        >
          <option value={productionId}>이 공연</option>
          {others.map((p) => (
            <option key={p.productionId} value={p.productionId}>
              {p.title}
            </option>
          ))}
        </select>
      </label>
      <label className="field md:w-[280px]">
        <span className="label">겹쳐 볼 지난 회차</span>
        <select
          className="input"
          value={chosen?.eventId ?? ''}
          disabled={rounds.length === 0}
          onChange={(e) => {
            const round = rounds.find((r) => r.eventId === e.target.value);
            onChoose(round ? { eventId: round.eventId, label: kstStamp(round.startsAt) } : null);
          }}
        >
          <option value="">{rounds.length === 0 && !detail.isPending ? '고를 회차가 없습니다' : '고르지 않음'}</option>
          {rounds.map((r) => (
            <option key={r.eventId} value={r.eventId}>
              {kstStamp(r.startsAt)}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

export function PastRoundPicker(props: PastRoundPickerProps) {
  const [isOpen, setOpen] = useState(false);
  if (isOpen) return <Pickers {...props} />;
  return (
    <button className="btn btn-outline btn-sm" type="button" style={{ alignSelf: 'flex-start' }} onClick={() => setOpen(true)}>
      지난 회차와 겹쳐 보기
    </button>
  );
}
