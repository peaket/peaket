'use client';
// 옵션 시트 "옵션 고르기"(d5 §5.15, ADR-0066): 옵션 있는 상품, 또는 수령 방식을 골라야 하는 상품의 카드 장바구니 버튼이 연다.
// 휴대폰(768 미만)은 바텀 시트([[장바구니에 담기]] 위 · [닫기] 아래), 태블릿·데스크톱은 작은 대화상자(오른쪽 정렬 [닫기] [장바구니에 담기]).
// 시트·대화상자 전환은 ds Dialog layout="auto"가 하고, 버튼 배치는 같은 768 중단점의 md: 유틸로 바꾼다.
// 옵션은 계약 options 그대로 여러 개일 수 있다(이름마다 Select 하나). 수령 방식은 배송/현장 수령 시간대 중에서 고른다.
import { useState } from 'react';
import { Dialog } from '@peaket/ds/Dialog';
import { RadioGroup } from '@peaket/ds/RadioGroup';
import { MenuSelect } from '@peaket/ds/MenuSelect';
import { QuantityStepper } from '@/entities/cart';
import { won, type ProductOption, type ProductView } from '@/entities/product';
import type { ShopPickupOption } from '@/entities/product/browser';

export interface OptionSheetProps {
  product: ProductView | null;
  /** 배송/현장 수령 시간대 후보(없으면 수령 방식 선택을 그리지 않는다) */
  pickupOptions: readonly ShopPickupOption[];
  /** 이 상품을 더 담을 수 있는 수량(계정당 한도 − 이미 담은 수량). 없으면 계정당 한도만 본다 */
  remaining?: number;
  onClose: () => void;
  onAdd: (product: ProductView, options: Readonly<Record<string, string>>, quantity: number, pickup: ShopPickupOption | undefined) => void;
  onLimit: (limit: number) => void;
}

export function OptionSheet({ product, pickupOptions, remaining, onClose, onAdd, onLimit }: OptionSheetProps) {
  return product ? <OptionSheetBody key={product.id} product={product} pickupOptions={pickupOptions} remaining={remaining} onClose={onClose} onAdd={onAdd} onLimit={onLimit} /> : null;
}

function defaultsOf(options: readonly ProductOption[] | undefined): Record<string, string> {
  return Object.fromEntries((options ?? []).map((o) => [o.label, o.defaultValue]));
}

function OptionSheetBody({ product: p, pickupOptions, remaining, onClose, onAdd, onLimit }: OptionSheetProps & { product: ProductView }) {
  const [chosen, setChosen] = useState<Record<string, string>>(() => defaultsOf(p.options));
  const [qty, setQty] = useState(1);
  const [pickupValue, setPickupValue] = useState(() => pickupOptions[0]?.value ?? '');
  const options = p.options ?? [];
  const limit = p.perAccountLimit ?? 99;
  const max = Math.max(1, Math.min(limit, remaining === undefined ? limit : remaining === 0 ? 1 : remaining));
  const add = () => onAdd(p, chosen, qty, pickupOptions.find((o) => o.value === pickupValue) ?? pickupOptions[0]);
  return (
    <Dialog
      open
      onClose={onClose}
      layout="auto"
      maxWidth={400}
      title={options.length > 0 ? '옵션 고르기' : '수령 방식 고르기'}
      description={<span className="muted">{`${p.title} · ${won(p.price)}`}</span>}
      actions={
        <>
          <button className="btn btn-primary btn-lg btn-block md:hidden" type="button" onClick={add}>
            장바구니에 담기
          </button>
          <button className="btn btn-ghost btn-block md:hidden" type="button" onClick={onClose}>
            닫기
          </button>
          <button className="btn btn-ghost hidden md:inline-flex" type="button" onClick={onClose}>
            닫기
          </button>
          <button className="btn btn-primary hidden md:inline-flex" type="button" onClick={add}>
            장바구니에 담기
          </button>
        </>
      }
    >
      {options.map((o, i) => (
        <MenuSelect
          key={o.label}
          id={`os-opt-${i}`}
          label={o.label}
          requiredMark
          value={chosen[o.label] ?? o.defaultValue}
          onChange={(e) => setChosen((c) => ({ ...c, [o.label]: e.target.value }))}
          options={o.values.map((v) => ({ value: v, label: v }))}
        />
      ))}
      <div className="field">
        <span className="label" id="os-qty-l">
          수량
        </span>
        <QuantityStepper labelledBy="os-qty-l" describedBy="os-qty-h" value={qty} max={max} onChange={setQty} onLimit={() => onLimit(limit)} />
        <span className="hint" id="os-qty-h">
          {p.perAccountLimit !== null ? `계정당 최대 ${p.perAccountLimit}개까지 구매할 수 있습니다` : '수량을 고를 수 있습니다'}
        </span>
      </div>
      {pickupOptions.length > 0 ? (
        <RadioGroup
          name="os-pickup"
          legend="수령 방식"
          requiredMark
          options={pickupOptions.map((o) => ({ value: o.value, label: o.label, ...(o.description ? { description: o.description } : {}) }))}
          value={pickupValue}
          onValueChange={setPickupValue}
        />
      ) : null}
    </Dialog>
  );
}
