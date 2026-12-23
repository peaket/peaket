// 공연장 칸(등록·등록 정보 고치기 공통). 등록된 공연장을 찾아 고르거나, 없으면 이름을 적고 주소를 찾아 넣는다(ADR-0507 결정 5).
import { useState } from 'react';
import type { PlaceChoice } from '../../model/form';
import { searchPlaces, type NameHit } from '../../model/wizard-api';
import { AddressSearch } from '../parts/AddressSearch';
import { NameSearch } from '../parts/NameSearch';
import { CHIP_STYLE, errorAttrs, FieldLabel, FieldMessage } from './fields';

const PLACE_NAME_MAX = 100;

export interface PlaceFieldProps {
  id: string;
  place: PlaceChoice | null;
  error: string | undefined;
  hint?: string;
  disabled?: boolean;
  onChange: (place: PlaceChoice | null) => void;
  onSearchError: (e: unknown) => void;
}

export function PlaceField({ id, place, error, hint, disabled, onChange, onSearchError }: PlaceFieldProps) {
  // 사용자가 누른 버튼이 사라질 때만 다음 칸으로 초점을 옮긴다(처음 그릴 때는 옮기지 않는다)
  const [touched, setTouched] = useState(false);
  const hintId = hint ? `${id}-h` : undefined;
  const switchTo = (next: PlaceChoice | null) => {
    setTouched(true);
    onChange(next);
  };
  return (
    <div className="field col-span-2">
      <FieldLabel htmlFor={id} required>
        공연장
      </FieldLabel>
      {/* 줄마다 key를 달아 버튼을 다시 쓰지 않게 한다(다시 쓰면 autoFocus가 걸리지 않는다) */}
      {place?.kind === 'picked' ? (
        <div key="picked" className="row" style={CHIP_STYLE}>
          <span className="t-sm grow" id={id} tabIndex={-1}>
            {place.name}
          </span>
          {/* eslint-disable-next-line jsx-a11y/no-autofocus -- 공연장을 고른 뒤에만 켠다. 입력 칸이 사라져 초점을 옮겨야 한다 */}
          <button className="btn btn-ghost btn-sm" type="button" autoFocus={touched} disabled={disabled} aria-label={`공연장 ${place.name} 바꾸기`} onClick={() => switchTo(null)}>
            바꾸기
          </button>
        </div>
      ) : place?.kind === 'new' ? (
        <div key="new" className="col" style={{ gap: 8 }}>
          <input
            className={error ? 'input is-error' : 'input'}
            id={id}
            type="text"
            placeholder="공연장 이름"
            aria-label="공연장 이름"
            value={place.name}
            maxLength={PLACE_NAME_MAX}
            disabled={disabled}
            // eslint-disable-next-line jsx-a11y/no-autofocus -- [직접 입력하기]를 누른 뒤에만 켠다. 누른 버튼이 사라져 초점을 옮겨야 한다
            autoFocus={touched}
            onChange={(e) => onChange({ ...place, name: e.target.value })}
            {...errorAttrs(id, error, hintId)}
          />
          <AddressSearch id={`${id}-address`} address={place.address} invalid={!!error} describedBy={errorAttrs(id, error)['aria-describedby']} disabled={disabled} onSelect={(address) => onChange({ ...place, address })} />
          <button className="btn btn-text" type="button" style={{ alignSelf: 'flex-start' }} disabled={disabled} onClick={() => switchTo(null)}>
            목록에서 찾기
          </button>
        </div>
      ) : (
        <div key="search" className="row wrap" style={{ gap: 8, alignItems: 'flex-start' }}>
          <NameSearch
            inputId={id}
            placeholder="공연장 찾기"
            listLabel="공연장 후보"
            emptyText="찾는 공연장이 없으면 직접 입력해 주세요"
            describedBy={errorAttrs(id, error, hintId)['aria-describedby']}
            invalid={!!error}
            autoFocus={touched}
            disabled={disabled}
            search={searchPlaces}
            onError={onSearchError}
            onPick={(h: NameHit) => switchTo({ kind: 'picked', id: h.id, name: h.name })}
          />
          <button className="btn btn-outline" type="button" style={{ minHeight: 48, flex: 'none' }} disabled={disabled} onClick={() => switchTo({ kind: 'new', name: '', address: '' })}>
            직접 입력하기
          </button>
        </div>
      )}
      <FieldMessage id={id} error={error} />
      {hint ? (
        <span className="hint" id={hintId}>
          {hint}
        </span>
      ) : null}
    </div>
  );
}
