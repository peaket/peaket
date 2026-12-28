'use client';
// 현장에서 받은 상품을 반품할 때 택배가 가지러 갈 곳(ADR-0630)과 판매자 제공 동의(개인정보 보호법 §17). 연락처는 서버가 계정에 등록한 번호로 채운다(ADR-0503).
import { useId, useState } from 'react';
import { ConsentCheckbox } from '@peaket/ds/ConsentCheckbox';
import { kakaoPostcode } from '@/shared/lib/kakao-postcode';
import type { PickupInput } from '../model/return-request';

const PROVISION: readonly [string, string][] = [
  ['받는 자', '이 상품의 판매자'],
  ['목적', '반품할 상품을 택배로 거두는 일. 광고·홍보에는 쓰지 않습니다'],
  ['항목', '이름·연락처·수거 주소, 주문번호, 반품 상품·수량'],
  ['보유 기간', '반품이 끝날 때까지'],
  ['거부권과 불이익', '동의를 거부할 수 있습니다. 동의하지 않으면 택배로 거둘 수 없어 고객센터에서 다른 방법을 안내합니다'],
];

export interface PickupFieldsProps {
  value: PickupInput;
  onChange(next: PickupInput): void;
  isAgreed: boolean;
  onAgree(isAgreed: boolean): void;
  disabled: boolean;
}

export function PickupFields({ value, onChange, isAgreed, onAgree, disabled }: PickupFieldsProps) {
  const id = useId();
  const [isTyping, setIsTyping] = useState(false);

  async function search() {
    try {
      await kakaoPostcode().open((parts) => onChange({ ...value, postalCode: parts.postalCode, address: parts.address }));
    } catch {
      setIsTyping(true);
    }
  }

  return (
    <section className="col" style={{ gap: 12 }} aria-labelledby={`${id}-h`}>
      <h3 className="label" id={`${id}-h`}>
        상품을 가지러 갈 곳
      </h3>
      <div className="field">
        <label className="label" htmlFor={`${id}-name`}>
          이름 <span className="opt">(필수)</span>
        </label>
        <input className="input" id={`${id}-name`} type="text" autoComplete="name" maxLength={50} disabled={disabled} value={value.recipientName} onChange={(e) => onChange({ ...value, recipientName: e.target.value })} />
        <span className="hint">택배 기사는 계정에 등록한 휴대폰 번호로 연락합니다</span>
      </div>
      <div className="field">
        <label className="label" htmlFor={`${id}-street`}>
          주소 <span className="opt">(필수)</span>
        </label>
        <div className="row" style={{ gap: 8 }}>
          {isTyping ? (
            <input className="input" style={{ width: 96, flex: 'none' }} aria-label="우편번호" inputMode="numeric" autoComplete="postal-code" maxLength={5} disabled={disabled} value={value.postalCode} onChange={(e) => onChange({ ...value, postalCode: e.target.value })} />
          ) : null}
          <input
            className="input grow"
            id={`${id}-street`}
            type="text"
            autoComplete="street-address"
            maxLength={200}
            disabled={disabled}
            readOnly={!isTyping}
            placeholder={isTyping ? undefined : '주소 찾기로 입력'}
            value={value.address}
            onChange={(e) => onChange({ ...value, address: e.target.value })}
          />
          <button className="btn btn-outline" type="button" style={{ height: 48, flex: 'none' }} disabled={disabled} onClick={() => void search()}>
            주소 찾기
          </button>
        </div>
        {isTyping ? (
          <span className="error-msg" role="alert">
            주소 검색을 불러오지 못했습니다. 우편번호와 주소를 직접 입력해 주세요
          </span>
        ) : null}
      </div>
      <div className="field">
        <label className="label" htmlFor={`${id}-detail`}>
          상세 주소 <span className="opt">(선택)</span>
        </label>
        <input className="input" id={`${id}-detail`} type="text" maxLength={100} disabled={disabled} value={value.addressDetail} onChange={(e) => onChange({ ...value, addressDetail: e.target.value })} />
      </div>
      <div className="card-flat col" style={{ gap: 10, padding: '12px 14px' }}>
        <h3 className="t-sm fw-b">판매자에게 수거 정보 제공</h3>
        <dl className="col" style={{ gap: 6 }}>
          {PROVISION.map(([dt, dd]) => (
            <div key={dt} className="col" style={{ gap: 2 }}>
              <dt className="t-xs fw-b muted">{dt}</dt>
              <dd className="t-sm">{dd}</dd>
            </div>
          ))}
        </dl>
        <ConsentCheckbox id={`${id}-agree`} label="위 내용에 동의합니다" requirement="required" checked={isAgreed} onCheckedChange={onAgree} disabled={disabled} />
      </div>
    </section>
  );
}
