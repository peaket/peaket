// 팔 좌석 고르기. 보이는 좌석은 방금 읽은 것이라, 정말 비었는지는 잡을 때 서버가 다시 본다(docs/features/box-office.md §3)
import { useState } from "react";
import { tiersOf, won } from "../../../features/box-office";
import type { BoxOfficeSeat } from "../../../shared/api/client";
import { RestrictedViewNote } from "./RestrictedViewNote";

/** 한 번에 그리는 좌석 수 [가정]. 더 있으면 이름으로 찾게 한다 */
const SHOWN_MAX = 60;

export interface SeatPickerProps {
  seats: readonly BoxOfficeSeat[];
  picked: readonly BoxOfficeSeat[];
  /** 한 번에 팔 수 있는 좌석 수 */
  max: number;
  isLocked: boolean;
  onToggle(seat: BoxOfficeSeat): void;
  onHold(): void;
}

export function SeatPicker({ seats, picked, max, isLocked, onToggle, onHold }: SeatPickerProps) {
  const [tier, setTier] = useState<string>();
  const [query, setQuery] = useState("");
  const words = query.trim();
  const found = seats.filter((s) => (tier === undefined || s.tierName === tier) && s.label.includes(words));
  const shown = found.slice(0, SHOWN_MAX);
  const isFull = picked.length >= max;
  const total = picked.reduce((sum, s) => sum + s.price, 0);
  const isPicked = (seat: BoxOfficeSeat) => picked.some((s) => s.seatId === seat.seatId);

  if (seats.length === 0) {
    return (
      <section className="card" style={{ padding: 20 }}>
        <p className="t-md">팔 수 있는 좌석이 없습니다.</p>
      </section>
    );
  }
  return (
    <section className="card col" style={{ padding: 16, gap: 12 }} aria-labelledby="bx-seats">
      <h2 className="t-lg" id="bx-seats">
        좌석 고르기
      </h2>
      <div className="row wrap" role="group" aria-label="등급" style={{ gap: 6 }}>
        <TierChip label={`모든 등급 ${seats.length}석`} isSelected={tier === undefined} onSelect={() => setTier(undefined)} />
        {tiersOf(seats).map((t) => (
          <TierChip key={t.name} label={`${t.name} ${won(t.price)} · ${t.count}석`} isSelected={tier === t.name} onSelect={() => setTier(t.name)} />
        ))}
      </div>
      <div className="field">
        <label className="label" htmlFor="bx-find">
          좌석 이름으로 찾기
        </label>
        <input id="bx-find" className="input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="예: 3열" autoComplete="off" />
      </div>
      <ul className="row wrap" style={{ gap: 8, maxHeight: 320, overflowY: "auto" }}>
        {shown.map((seat) => (
          <li key={seat.seatId}>
            <button
              type="button"
              className={isPicked(seat) ? "chip is-selected" : "chip"}
              style={{ minHeight: 48 }}
              aria-pressed={isPicked(seat)}
              disabled={isLocked || (isFull && !isPicked(seat))}
              onClick={() => onToggle(seat)}
            >
              {seat.restrictedView ? `${seat.label} · 시야 제한` : seat.label}
            </button>
          </li>
        ))}
      </ul>
      {found.length > shown.length ? <p className="t-sm">{found.length}석 가운데 {shown.length}석을 보이고 있습니다. 좌석 이름으로 찾아 주세요.</p> : null}
      {found.length === 0 ? <p className="t-sm">찾는 좌석이 없습니다.</p> : null}
      <p className="t-md fw-b num" role="status">
        {picked.length === 0 ? `한 번에 ${max}석까지 고를 수 있습니다` : `${picked.map((s) => s.label).join(", ")} · ${won(total)}`}
      </p>
      <RestrictedViewNote seats={picked} />
      <button className="btn btn-primary btn-xl btn-block" type="button" disabled={isLocked || picked.length === 0} onClick={onHold}>
        {picked.length === 0 ? "좌석을 골라 주세요" : `${picked.length}석 잡기`}
      </button>
    </section>
  );
}

function TierChip({ label, isSelected, onSelect }: { label: string; isSelected: boolean; onSelect(): void }) {
  return (
    <button type="button" className={isSelected ? "chip is-selected" : "chip"} style={{ minHeight: 44 }} aria-pressed={isSelected} onClick={onSelect}>
      {label}
    </button>
  );
}
