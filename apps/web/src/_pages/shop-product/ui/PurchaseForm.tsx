'use client';
// 상품 상세의 고르기 칸(보드 SCR-015 isDetail): 옵션 ▾ · 수량 [− 1 +](계정당 최대 n개) · 수령 방식(필수).
// 데스크톱(lg)은 옵션과 수량을 두 칸에 나란히 둔다. 부가 상품은 수령 방식이 없다(현장·월렛 이용권, 택배 없음).
// 옵션은 계약 options 그대로 여러 개일 수 있다(이름마다 Select 하나, 첫 값을 기본으로 고른다).
import { RadioGroup, type RadioOption } from '@peaket/ds/RadioGroup';
import { Select } from '@peaket/ds/Select';
import { useState } from 'react';
import { QuantityStepper } from '@/entities/cart';
import type { ProductOption, ProductView } from '@/entities/product';

export interface PurchaseFormProps {
  product: ProductView;
  pickupOptions: readonly RadioOption[];
}

function defaultsOf(options: readonly ProductOption[] | undefined): Record<string, string> {
  return Object.fromEntries((options ?? []).map((o) => [o.label, o.defaultValue]));
}

export function PurchaseForm({ product: p, pickupOptions }: PurchaseFormProps) {
  const [chosen, setChosen] = useState<Record<string, string>>(() => defaultsOf(p.options));
  const [qty, setQty] = useState(1);
  const options = p.options ?? [];
  const max = p.perAccountLimit ?? 99;
  return (
    <>
      <div className="col gap-5 lg:grid lg:grid-cols-2 lg:items-start">
        {options.map((o, i) => (
          <Select
            key={o.label}
            id={`opt-${i}`}
            label={o.label}
            requiredMark
            value={chosen[o.label] ?? o.defaultValue}
            onChange={(e) => setChosen((c) => ({ ...c, [o.label]: e.target.value }))}
            options={o.values.map((v) => ({ value: v, label: v }))}
          />
        ))}
        <div className="field">
          <span className="label" id="qty-l">
            수량
          </span>
          <QuantityStepper labelledBy="qty-l" describedBy="qty-h" value={qty} max={max} onChange={setQty} />
          <span className="hint" id="qty-h">
            {p.perAccountLimit !== null ? `계정당 최대 ${p.perAccountLimit}개까지 구매할 수 있습니다` : '수량을 고를 수 있습니다'}
          </span>
        </div>
      </div>
      {pickupOptions.length > 0 ? (
        <RadioGroup name="pick-a" legend="수령 방식" requiredMark options={pickupOptions} defaultValue={pickupOptions[0]?.value} />
      ) : null}
    </>
  );
}
