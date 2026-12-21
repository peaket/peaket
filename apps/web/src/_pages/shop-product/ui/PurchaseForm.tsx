'use client';
// 상품 상세의 고르기 칸(보드 SCR-015 isDetail): 옵션 ▾ · 수량 [− 1 +](계정당 최대 n개) · 수령 방식(필수).
// 값은 ProductPurchaseProvider가 들고, [장바구니 담기]·[바로 구매]와 같은 값을 쓴다.
// 데스크톱(lg)은 옵션과 수량을 두 칸에 나란히 둔다. 부가 상품은 수령 방식이 없다(현장·월렛 이용권, 택배 없음).
import { RadioGroup } from '@peaket/ds/RadioGroup';
import { MenuSelect } from '@peaket/ds/MenuSelect';
import { QuantityStepper } from '@/entities/cart';
import { useProductPurchase } from './ProductPurchase';

export function PurchaseForm() {
  const { product: p, pickupOptions, selection, remaining, maxQuantity, setOption, setQuantity, setPickupValue } = useProductPurchase();
  const options = p.options ?? [];
  return (
    <>
      <div className="col gap-5 lg:grid lg:grid-cols-2 lg:items-start">
        {options.map((o, i) => (
          <MenuSelect
            key={o.label}
            id={`opt-${i}`}
            label={o.label}
            requiredMark
            value={selection.options[o.label] ?? o.defaultValue}
            onChange={(e) => setOption(o.label, e.target.value)}
            options={o.values.map((v) => ({ value: v, label: v }))}
          />
        ))}
        <div className="field">
          <span className="label" id="qty-l">
            수량
          </span>
          <QuantityStepper labelledBy="qty-l" describedBy="qty-h" value={selection.quantity} max={maxQuantity} onChange={setQuantity} />
          <span className="hint" id="qty-h">
            {p.perAccountLimit === null
              ? '수량을 고를 수 있습니다'
              : remaining === 0
                ? '계정당 살 수 있는 수량을 모두 담았습니다'
                : `계정당 최대 ${p.perAccountLimit}개까지 구매할 수 있습니다`}
          </span>
        </div>
      </div>
      {pickupOptions.length > 0 ? (
        <RadioGroup
          name="pick-a"
          legend="수령 방식"
          requiredMark
          options={pickupOptions.map((o) => ({ value: o.value, label: o.label, ...(o.description ? { description: o.description } : {}) }))}
          value={selection.pickupValue}
          onValueChange={setPickupValue}
        />
      ) : null}
    </>
  );
}
