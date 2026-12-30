'use client';
// SCR-023 상품 폼의 입력 칸들. 유형이 티켓 연동 여부를 정하고, 그에 따라 수령 방식·연결 공연·배송 칸이 바뀐다.
import type { Dispatch, SetStateAction } from 'react';
import type { Fulfillment, PartnerProductDetail } from '@/shared/api/partner-live';
import { ADDON_REFUND_RULE, GOODS_REFUND_RULE } from '../../model/products';
import { ADDON_FULFILLMENTS, commaDigits, productTypeLabel, type ProductFormErrors, type ProductFormValues } from '../../model/product-live';
import { LinkedEventFields } from './LinkedEventFields';
import { PickupSlotFields } from './PickupSlotFields';
import { FieldError, FormSelect, invalidProps } from './product-fields';

const TYPES = [
  { value: 'MERCH', label: '공식 MD 굿즈(응원봉·의류·포토카드 등)' },
  { value: 'PARKING', label: '공연장 주차권' },
  { value: 'VIP', label: 'VIP 패키지' },
];

const FULFILLMENTS: readonly { value: Fulfillment; label: string }[] = [
  { value: 'DELIVERY', label: '택배 배송' },
  { value: 'PICKUP', label: '현장 수령(공연 당일)' },
];

const GRID = 'grid grid-cols-2 gap-x-4 gap-y-5 lg:gap-x-6';

interface FieldsProps {
  values: ProductFormValues;
  errors: ProductFormErrors;
  setValues: Dispatch<SetStateAction<ProductFormValues>>;
}
type TypeFieldProps = FieldsProps;
type FulfillmentFieldProps = FieldsProps;
type SaleTermFieldsProps = FieldsProps;
type ShippingFeeFieldProps = FieldsProps;
type ReturnFieldsProps = FieldsProps;

export interface ProductFormFieldsProps extends FieldsProps {
  /** 고치는 상품의 마지막으로 아는 서버 값(새 상품이면 null). 이미 연결된 공연과 회차를 선택지로 남긴다 */
  saved: PartnerProductDetail | null;
  isEditing: boolean;
}

/** 칸 하나를 바꾼다 */
const setterOf =
  (setValues: FieldsProps['setValues']) =>
  <K extends keyof ProductFormValues>(key: K, value: ProductFormValues[K]) =>
    setValues((prev) => ({ ...prev, [key]: value }));

export function ProductFormFields({ values: v, errors, setValues, saved, isEditing }: ProductFormFieldsProps) {
  const set = setterOf(setValues);
  const delivery = v.fulfillments.includes('DELIVERY');
  const goods = !v.ticketLinked;
  return (
    <div className={GRID}>
      <TypeField values={v} errors={errors} setValues={setValues} />

      <div className="field">
        <label className="label" htmlFor="p-name">
          상품명 (필수)
        </label>
        <input className="input" id="p-name" type="text" value={v.name} onChange={(e) => set('name', e.target.value)} {...invalidProps('p-name-e', errors.name)} />
        <FieldError id="p-name-e">{errors.name}</FieldError>
      </div>
      <div className="field">
        <label className="label" htmlFor="p-price">
          가격 (필수)
        </label>
        <div className="input-group">
          <span className="muted fw-b">₩</span>
          <input id="p-price" type="text" inputMode="numeric" value={v.price} onChange={(e) => set('price', commaDigits(e.target.value))} {...invalidProps('p-price-e', errors.price)} />
        </div>
        <FieldError id="p-price-e">{errors.price}</FieldError>
      </div>

      <div className="field">
        <label className="label" htmlFor="p-stock">
          한정 수량 <span className="opt">(선택)</span>
        </label>
        <div className="input-group">
          <input id="p-stock" type="text" inputMode="numeric" value={v.limitedQty} onChange={(e) => set('limitedQty', commaDigits(e.target.value))} {...invalidProps('p-stock-e', errors.limitedQty, 'p-stock-h')} />
          <span className="muted">개</span>
        </div>
        <span className="hint" id="p-stock-h">
          비우면 한정하지 않습니다. 결제 직전에 재고를 확정합니다
        </span>
        <FieldError id="p-stock-e">{errors.limitedQty}</FieldError>
      </div>

      <SaleTermFields values={v} errors={errors} setValues={setValues} />
      <FulfillmentField values={v} errors={errors} setValues={setValues} />

      <div className="field">
        <span className="label" id="p-refund-l">
          취소·반품 기준 (PEAKET 공통, 바꿀 수 없음)
        </span>
        <p className="card-flat t-sm" aria-labelledby="p-refund-l" style={{ padding: '10px 12px' }}>
          {goods ? GOODS_REFUND_RULE : ADDON_REFUND_RULE}
        </p>
      </div>

      {v.ticketLinked ? (
        <LinkedEventFields
          productionId={v.linkedProductionId}
          eventId={v.linkedEventId}
          linked={saved}
          errors={errors}
          onProduction={(productionId) => setValues((prev) => ({ ...prev, linkedProductionId: productionId, linkedEventId: '' }))}
          onEvent={(eventId) => set('linkedEventId', eventId)}
        />
      ) : null}

      {delivery ? <ShippingFeeField values={v} errors={errors} setValues={setValues} /> : null}
      {goods ? <ReturnFields values={v} errors={errors} setValues={setValues} /> : null}
      {goods && v.fulfillments.includes('PICKUP') ? <PickupSlotFields slots={v.pickupSlots} errors={errors.slotRows ?? {}} error={errors.pickupSlots} onChange={(slots) => set('pickupSlots', slots)} /> : null}

      <div className="field col-span-2">
        <label className="label" htmlFor="p-opt">
          옵션 <span className="opt">(선택)</span>
        </label>
        <textarea className="textarea" id="p-opt" rows={2} style={{ minHeight: 64 }} value={v.options} onChange={(e) => set('options', e.target.value)} {...invalidProps('p-opt-e', errors.options, 'p-opt-h')} />
        <span className="hint" id="p-opt-h">
          옵션 이름 뒤에 값을 쉼표로 나눠 적습니다(예: 색상: 인디고, 화이트). 옵션이 여럿이면 줄을 바꿔 적습니다
        </span>
        <FieldError id="p-opt-e">{errors.options}</FieldError>
      </div>
      <div className="field col-span-2">
        <label className="label" htmlFor="p-desc">
          상품 설명 <span className="opt">(선택)</span>
        </label>
        <textarea className="textarea" id="p-desc" style={{ minHeight: 96 }} value={v.description} onChange={(e) => set('description', e.target.value)} {...invalidProps('p-desc-e', errors.description)} />
        <FieldError id="p-desc-e">{errors.description}</FieldError>
      </div>

      <div className="col" style={{ gap: 8 }}>
        <span className="label">판매·양도 조건</span>
        <label className="check-row" style={{ alignItems: 'center' }}>
          <input className="sw" type="checkbox" role="switch" checked={v.transferable} onChange={(e) => set('transferable', e.target.checked)} aria-describedby="p-transfer-h" />
          티켓과 함께 양도 허용
        </label>
        <span className="hint" id="p-transfer-h">
          VIP 패키지는 양도 불가가 기본입니다
        </span>
      </div>
      <div className="field">
        <label className="label" htmlFor="p-status">
          저장 상태
        </label>
        <FormSelect id="p-status" value={v.status} onChange={(status) => set('status', status as 'DRAFT' | 'PUBLISHED' | 'HIDDEN')}>
          <option value="PUBLISHED">게시</option>
          <option value="DRAFT">초안으로 저장</option>
          {isEditing ? <option value="HIDDEN">숨김</option> : null}
        </FormSelect>
      </div>
    </div>
  );
}

/** 부가 상품은 월렛 이용권뿐이고, 굿즈로 되돌아오면 택배부터 켠다 */
function fulfillmentsFor(type: string, prev: ProductFormValues): Fulfillment[] {
  if (type !== 'MERCH') return ADDON_FULFILLMENTS;
  return prev.ticketLinked ? ['DELIVERY'] : prev.fulfillments;
}

/** 상품 유형과, 고른 유형이 어떤 칸을 여는지의 안내 */
function TypeField({ values: v, errors, setValues }: TypeFieldProps) {
  const goods = !v.ticketLinked;
  return (
    <>
      <div className="field">
        <label className="label" htmlFor="p-type">
          상품 유형 (필수)
        </label>
        <FormSelect
          id="p-type"
          value={v.type}
          {...invalidProps('p-type-e', errors.type, 'p-type-h')}
          onChange={(type) =>
            setValues((prev) => ({
              ...prev,
              type,
              ticketLinked: type !== 'MERCH',
              fulfillments: fulfillmentsFor(type, prev),
            }))
          }
        >
          {TYPES.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
          {TYPES.some((t) => t.value === v.type) ? null : <option value={v.type}>{productTypeLabel(v.type)}</option>}
        </FormSelect>
        <span className="hint" id="p-type-h">
          유형을 바꾸면 아래 입력 칸이 바뀝니다
        </span>
        <FieldError id="p-type-e">{errors.type}</FieldError>
      </div>
      <div style={{ alignSelf: 'center' }}>
        <div className="banner banner-info" role="status" aria-live="polite">
          <i className={goods ? 'ic ic-bag' : 'ic ic-ticket'} aria-hidden="true" />
          <div className="banner-body">
            <span className="banner-title">{goods ? '공식 굿즈 입력 칸입니다' : '티켓 연동 부가 상품 입력 칸입니다'}</span>
            {goods ? '로그인한 회원이면 티켓 예매와 관계없이 삽니다.' : '유효 티켓을 가진 분만 마이 티켓에서 삽니다.'}
          </div>
        </div>
      </div>
    </>
  );
}

function FulfillmentField({ values: v, errors, setValues }: FulfillmentFieldProps) {
  const set = setterOf(setValues);
  if (v.ticketLinked)
    return (
      <div className="field">
        <span className="label">수령 방식</span>
        <p className="t-sm">월렛 이용권</p>
        <span className="hint">부가 상품은 실물을 보내지 않고 팬의 월렛에 이용권으로 넣습니다. 굿즈는 따로 등록하세요.</span>
        <FieldError id="p-ful-e">{errors.fulfillments}</FieldError>
      </div>
    );
  return (
    <fieldset className="col" style={{ gap: 10 }} aria-describedby={errors.fulfillments ? 'p-ful-e' : undefined}>
      <legend className="label" style={{ marginBottom: 10 }}>
        수령 방식 (필수)
      </legend>
      {FULFILLMENTS.map(({ value: f, label }) => (
        <label key={f} className="check-row">
          <input
            className="cb"
            type="checkbox"
            checked={v.fulfillments.includes(f)}
            onChange={() => set('fulfillments', v.fulfillments.includes(f) ? v.fulfillments.filter((x) => x !== f) : [...v.fulfillments, f])}
          />
          {label}
        </label>
      ))}
      <FieldError id="p-ful-e">{errors.fulfillments}</FieldError>
    </fieldset>
  );
}

/** 언제부터 언제까지, 한 사람에게 몇 개까지 파는지 */
function SaleTermFields({ values: v, errors, setValues }: SaleTermFieldsProps) {
  const set = setterOf(setValues);
  return (
    <>
      <div className="field">
        <label className="label" htmlFor="p-limit">
          한 사람 최대 수량 <span className="opt">(선택)</span>
        </label>
        <div className="input-group">
          <input id="p-limit" type="text" inputMode="numeric" value={v.perAccountLimit} onChange={(e) => set('perAccountLimit', commaDigits(e.target.value))} {...invalidProps('p-limit-e', errors.perAccountLimit, 'p-limit-h')} />
          <span className="muted">개</span>
        </div>
        <span className="hint" id="p-limit-h">
          한 계정이 앞서 산 수량까지 더해 셉니다. 비우면 한도가 없습니다
        </span>
        <FieldError id="p-limit-e">{errors.perAccountLimit}</FieldError>
      </div>
      <div className="field">
        <label className="label" htmlFor="p-from">
          판매 시작 <span className="opt">(선택)</span>
        </label>
        <input className="input" id="p-from" type="datetime-local" value={v.saleStartsAt} onChange={(e) => set('saleStartsAt', e.target.value)} aria-describedby="p-from-h" />
        <span className="hint" id="p-from-h">
          한국 시각입니다. 비우면 게시하자마자 팝니다
        </span>
      </div>
      <div className="field">
        <label className="label" htmlFor="p-until">
          판매 끝 <span className="opt">(선택)</span>
        </label>
        <input className="input" id="p-until" type="datetime-local" value={v.saleEndsAt} onChange={(e) => set('saleEndsAt', e.target.value)} {...invalidProps('p-until-e', errors.saleEndsAt, 'p-until-h')} />
        <span className="hint" id="p-until-h">
          비우면 숨기거나 다 팔릴 때까지 팝니다
        </span>
        <FieldError id="p-until-e">{errors.saleEndsAt}</FieldError>
      </div>
    </>
  );
}

/** 택배로 보낼 때만 있는 칸 */
function ShippingFeeField({ values: v, errors, setValues }: ShippingFeeFieldProps) {
  const set = setterOf(setValues);
  return (
    <div className="field">
      <label className="label" htmlFor="p-ship">
        배송비(편도) (필수)
      </label>
      <div className="input-group">
        <span className="muted fw-b">₩</span>
        <input id="p-ship" type="text" inputMode="numeric" value={v.shippingFee} onChange={(e) => set('shippingFee', commaDigits(e.target.value))} {...invalidProps('p-ship-e', errors.shippingFee)} />
      </div>
      <FieldError id="p-ship-e">{errors.shippingFee}</FieldError>
    </div>
  );
}

/** 단순 변심 반품의 조건. 현장에서 받은 굿즈도 택배로 돌려보낸다 */
function ReturnFields({ values: v, errors, setValues }: ReturnFieldsProps) {
  const set = setterOf(setValues);
  return (
    <>
      <div className="field">
        <label className="label" htmlFor="p-rship">
          단순 변심 반품 배송비(편도) (필수)
        </label>
        <div className="input-group">
          <span className="muted fw-b">₩</span>
          <input id="p-rship" type="text" inputMode="numeric" value={v.returnShippingFee} onChange={(e) => set('returnShippingFee', commaDigits(e.target.value))} {...invalidProps('p-rship-e', errors.returnShippingFee)} />
        </div>
        <FieldError id="p-rship-e">{errors.returnShippingFee}</FieldError>
      </div>
      <div className="field col-span-2">
        <label className="label" htmlFor="p-raddr">
          반품 받을 주소 (필수)
        </label>
        <input className="input" id="p-raddr" type="text" value={v.returnAddress} onChange={(e) => set('returnAddress', e.target.value)} {...invalidProps('p-raddr-e', errors.returnAddress)} />
        <FieldError id="p-raddr-e">{errors.returnAddress}</FieldError>
      </div>
    </>
  );
}
