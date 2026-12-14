'use client';
// 자동 배정 공연의 '수동 선택' 카드(CMP-057 manual, d5 §5.10 ⑦). 희망 조건이 없거나 배정하지 못했을 때 등급·매수·휠체어석을 골라 배정을 요청한다.
// 고른 값은 저장하지 않고 홀드 요청에만 싣는다. 화면에서 늦게 가져온다(첫 JS 예산, docs/frontend.md §5.8).
import { useState } from 'react';
import type { AutoFailure, Wish } from '../model/booking-runtime';
import { QtyStepper } from './SeatControls';

export interface AutoWishFormProps {
  reason: Exclude<AutoFailure, 'unavailable'>;
  tiers: readonly { tierId: string; name: string }[];
  /** 1인 매수 한도 */
  limit: number;
  /** 처음 값(앞에서 고른 값, 없으면 기본값) */
  initial: Wish;
  onSubmit(wish: Wish): void;
}

export function AutoWishForm({ reason, tiers, limit, initial, onSubmit }: AutoWishFormProps) {
  const [firstTierId, setTier] = useState(initial.firstTierId);
  const [count, setCount] = useState(initial.count);
  const [wheelchair, setWheelchair] = useState(initial.wheelchair);
  return (
    <div className="col px-4 pt-5 pb-8 md:items-center md:px-0 md:py-10 lg:py-12">
      <h1 className="sr-only">좌석 선택</h1>
      <section className="card pad-lg col w-full md:max-w-[480px] lg:max-w-[520px]" style={{ gap: 16 }} aria-labelledby="am-h" aria-live="polite">
        <h2 className="t-lg" id="am-h">
          수동 선택
        </h2>
        {reason === 'wish-error' ? (
          <p className="error-msg" role="alert">
            <i className="ic ic-alert-circle" aria-hidden="true" />
            희망 조건을 다시 골라 주세요
          </p>
        ) : reason === 'no-match' ? (
          <p className="row t-sm" role="status" style={{ gap: 8, alignItems: 'flex-start' }}>
            <i className="ic ic-alert tx-warning" aria-hidden="true" />
            <span>희망 조건에 맞는 좌석이 없습니다. 남은 등급에서 골라 주세요</span>
          </p>
        ) : (
          <p className="t-sm" role="status">
            희망 조건을 골라 주세요
          </p>
        )}
        <div className="col" style={{ gap: 10 }}>
          <span className="label" id="am-tier-l">
            {reason === 'choose' ? '등급' : '남은 등급'}
          </span>
          <div className="row wrap" style={{ gap: 20 }} role="radiogroup" aria-labelledby="am-tier-l">
            {tiers.map((t) => (
              <label key={t.tierId} className="check-row">
                <input className="rd" type="radio" name="am-tier" value={t.tierId} checked={t.tierId === firstTierId} onChange={() => setTier(t.tierId)} />
                {t.name}
              </label>
            ))}
          </div>
        </div>
        <div className="col" style={{ gap: 6 }}>
          <div className="row between">
            <span className="label" id="am-qty-l">
              매수
            </span>
            <QtyStepper initial={count} max={limit} labelledBy="am-qty-l" describedBy="am-qty-h" onChange={setCount} />
          </div>
          <p className="hint" id="am-qty-h">
            한 공연에서 최대 {limit}매까지 구매할 수 있습니다
          </p>
        </div>
        {/* 늘 보인다: 휠체어석이 필요한 사람이 모르는 사이 일반석을 배정받지 않게(ADR-0455) */}
        <label className="check-row">
          <input className="cb" type="checkbox" checked={wheelchair} onChange={(e) => setWheelchair(e.target.checked)} />
          휠체어석이 필요합니다
        </label>
        {/* 이 카드에 없는 조건(2순위·분리 허용)은 기본값으로 보낸다 */}
        <button className="btn btn-primary btn-lg btn-block" type="button" onClick={() => onSubmit({ firstTierId, count, wheelchair, allowSplit: false })}>
          배정 요청
        </button>
      </section>
    </div>
  );
}
