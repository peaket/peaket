'use client';
// 직접 입력한 공연장의 주소 찾기(ADR-0507 결정 5). 주소는 검색에서 고른 값만 들어가고 손으로 치지 못한다.
// 검색 스크립트는 [주소 찾기]를 누른 뒤에만 싣고, 새 창이 아니라 이 칸 아래에 펼친다(COOP same-origin).
import { useEffect, useRef, useState } from 'react';
import { kakaoPostcode } from '@/shared/lib/kakao-postcode';

export interface AddressSearchProps {
  /** 주소 칸의 요소 id */
  id: string;
  address: string;
  invalid: boolean;
  describedBy: string | undefined;
  disabled?: boolean | undefined;
  onSelect: (address: string) => void;
}

type SearchPhase = 'idle' | 'loading' | 'open' | 'failed';

export function AddressSearch({ id, address, invalid, describedBy, disabled, onSelect }: AddressSearchProps) {
  const [phase, setPhase] = useState<SearchPhase>('idle');
  /** 펼친 검색의 번호. 닫혀 있으면 null. 찾을 때마다 새 자리(key)에 펼쳐, 닫은 검색이 늦게 와도 지금 자리에 끼어들지 않는다 */
  const [session, setSession] = useState<number | null>(null);
  const sessions = useRef(0);
  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  /** 검색을 펼친 뒤 이름을 고쳐도 옛 값을 되살리지 않게 지금 그린 화면의 함수를 부른다 */
  const select = useRef(onSelect);
  useEffect(() => {
    select.current = onSelect;
  }, [onSelect]);

  useEffect(() => {
    if (session === null || !box.current) return;
    let active = true;
    const finish = (next: SearchPhase) => {
      if (!active) return;
      active = false;
      setSession(null);
      setPhase(next);
    };
    kakaoPostcode()
      .embed(box.current, {
        onComplete: (parts) => {
          if (!active) return;
          if (parts.address !== '') select.current(parts.address);
          finish('idle');
          field.current?.focus();
        },
        onClose: () => finish('idle'),
      })
      .then(
        () => {
          if (active) setPhase('open');
        },
        () => finish('failed'),
      );
    return () => {
      active = false;
    };
  }, [session]);

  function search() {
    sessions.current += 1;
    setSession(sessions.current);
    setPhase('loading');
  }

  function close() {
    setSession(null);
    setPhase('idle');
    field.current?.focus();
  }

  return (
    <div className="col" style={{ gap: 8 }}>
      <div className="row" style={{ gap: 8 }}>
        <input
          ref={field}
          className={invalid ? 'input grow is-error' : 'input grow'}
          id={id}
          type="text"
          readOnly
          placeholder="[주소 찾기]로 넣어 주세요"
          aria-label="공연장 주소"
          value={address}
          disabled={disabled}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
        />
        <button className="btn btn-outline" type="button" style={{ minHeight: 48, flex: 'none' }} disabled={disabled} aria-busy={phase === 'loading' || undefined} onClick={search}>
          <i className="ic ic-search" aria-hidden="true" />
          주소 찾기
        </button>
      </div>
      {phase === 'failed' ? (
        <div className="row wrap" style={{ gap: 8 }} role="alert">
          <span className="error-msg">
            <i className="ic ic-alert-circle" aria-hidden="true" />
            주소 검색을 불러오지 못했습니다. 적은 내용은 그대로 있습니다
          </span>
          <button className="btn btn-outline btn-sm" type="button" disabled={disabled} onClick={search}>
            다시 시도
          </button>
        </div>
      ) : null}
      {session !== null ? (
        <div className="col" role="region" aria-label="주소 검색" style={{ gap: 8, padding: 12, border: '1px solid var(--border)', borderRadius: 'var(--r-lg)' }}>
          <div className="row between" style={{ gap: 8 }}>
            <span className="t-sm muted" role="status">
              {phase === 'loading' ? '주소 검색을 불러오는 중입니다' : '주소를 찾아 고르면 위 칸에 들어갑니다'}
            </span>
            <button className="btn btn-ghost btn-sm" type="button" onClick={close}>
              검색 닫기
            </button>
          </div>
          {/* 카카오 검색이 이 안에 들어온다. React는 이 상자의 안을 그리지 않는다 */}
          <div key={session} ref={box} style={{ height: 460, maxHeight: '70vh', overflow: 'hidden' }} />
        </div>
      ) : null}
    </div>
  );
}
