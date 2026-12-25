'use client';
// SCR-023 [상품 만들기]·[상품 고치기] 실제 API 판(openapi createPartnerProduct·updatePartnerProduct).
// 목업 ProductForm은 ?state= 미리보기에 남긴다.
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { createProduct, updateProduct, type PartnerProductCreate, type PartnerProductDetail, type PartnerProductUpdateBody } from '@/shared/api/partner-live';
import { isAnswerLost, isPreconditionFailed, isProblem, problemName } from '@/shared/api/problem';
import { productQuery, productSaved } from '@/shared/api/queries/merch';
import { routes } from '@/shared/config/routes';
import { useAttemptKeys } from '@/shared/lib/use-attempt-keys';
import { useSending } from '@/shared/lib/use-sending';
import { BigScreenNotice } from '@/shared/ui/BigScreenNotice';
import { ConfirmDialog } from '@/shared/ui/ConfirmDialog';
import { ADDON_REFUND_RULE, GOODS_REFUND_RULE } from '../../model/products';
import {
  EMPTY_PRODUCT_FORM,
  buildProductBody,
  commaDigits,
  detailToForm,
  productTypeLabel,
  savedText,
  saveRefusalText,
  serverFieldErrors,
  type ProductFormValues,
} from '../../model/product-live';
import { forgetCreated, leaveCreated, readCreated } from './created-notice';
import { LinkedEventFields } from './LinkedEventFields';
import { NoticeBanner, type Notice } from './NoticeBanner';
import { FieldError, FormSelect, invalidProps } from './product-fields';

const TYPES = [
  { value: 'MERCH', label: '공식 MD 굿즈(응원봉·의류·포토카드 등)' },
  { value: 'PARKING', label: '공연장 주차권' },
  { value: 'VIP', label: 'VIP 패키지' },
  { value: 'FAST_LANE', label: '패스트레인' },
];

const GRID = 'grid grid-cols-2 gap-x-4 gap-y-5 lg:gap-x-6';

type FormErrors = ReturnType<typeof buildProductBody>['errors'];
/** 저장의 결과. action은 사람이 이어서 고를 일이다 */
type Outcome = Notice & { action?: 'check-list' | 'reread' };

const CREATE_LOST: Outcome = { kind: 'error', text: '답을 받지 못했습니다. 상품이 이미 만들어졌을 수 있습니다. 적은 내용 그대로 다시 저장하면 상품은 하나만 만들어집니다.', action: 'check-list' };
const UPDATE_LOST: Outcome = { kind: 'error', text: '답을 받지 못했습니다. 이미 저장됐을 수 있습니다. 적은 값은 그대로 있으니 다시 저장해 주세요.' };

export function LiveProductForm({ listHref, editing }: { listHref: string; editing?: PartnerProductDetail }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [v, setV] = useState<ProductFormValues>(() => (editing ? detailToForm(editing) : EMPTY_PRODUCT_FORM));
  /** 고치는 상품의 마지막으로 아는 서버 값. 저장할 때마다 새 판으로 바뀐다 */
  const [saved, setSaved] = useState<PartnerProductDetail | null>(editing ?? null);
  const [errors, setErrors] = useState<FormErrors>({});
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const { isSending: saving, send } = useSending();
  const createKeys = useAttemptKeys();
  /** 답을 잃은 만들기의 내용들. 칸을 고쳐도 앞의 요청이 없던 일이 되지 않으므로 지우지 않는다 */
  const [lostCreates, setLostCreates] = useState<readonly string[]>([]);
  /** 고치기의 답을 잃은 적이 있는가 */
  const [wasUpdateLost, setWasUpdateLost] = useState(false);
  const [isAskingAgain, setIsAskingAgain] = useState(false);
  /** 만든 상품. 고치기 화면으로 옮겨 가는 동안 남은 폼이 하나를 더 만들지 않게 한다 */
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [createdStatus, setCreatedStatus] = useState(() => (editing ? readCreated(editing.productId) : null));
  useEffect(forgetCreated, []);

  const set = <K extends keyof ProductFormValues>(key: K, value: ProductFormValues[K]) => setV((prev) => ({ ...prev, [key]: value }));

  async function save({ isAgainConfirmed = false } = {}) {
    if (createdId !== null) return;
    const built = buildProductBody(v);
    setErrors(built.errors);
    setCreatedStatus(null);
    if (!built.body) {
      setOutcome({ kind: 'error', text: '표시한 칸을 채운 뒤 다시 저장해 주세요.' });
      return;
    }
    if (saved !== null) return update(saved, built.body);
    // 만들기 화면에는 '숨김'이 없다
    const body = built.body as PartnerProductCreate;
    const content = JSON.stringify(body);
    // 답을 잃은 내용 그대로면 같은 키로 나가 처음 답을 듣는다. 다른 내용이면 상품이 하나 더 생긴다
    const mayMakeAnother = lostCreates.length > 0 && !lostCreates.includes(content);
    if (mayMakeAnother && !isAgainConfirmed) {
      setIsAskingAgain(true);
      return;
    }
    return create(body, content);
  }

  async function create(body: PartnerProductCreate, content: string) {
    setOutcome(null);
    const others = lostCreates.filter((lost) => lost !== content);
    try {
      // 내용마다 키를 따로 기억한다. 고친 내용이 거절돼도 앞서 답을 잃은 내용의 키가 남는다
      const made = await createKeys.send(content, content, (key) => createProduct(body, key));
      productSaved(queryClient, made);
      leaveCreated(made.productId, made.status);
      setCreatedId(made.productId);
      router.replace(routes.product(made.productId));
    } catch (e) {
      if (isAnswerLost(e)) {
        setLostCreates([...others, content]);
        setOutcome(CREATE_LOST);
      } else {
        setLostCreates(others);
        explainRefusal(e);
      }
    }
  }

  async function update(before: PartnerProductDetail, body: PartnerProductUpdateBody) {
    setOutcome(null);
    try {
      const now = await updateProduct(before.productId, body, before.version);
      productSaved(queryClient, now);
      setSaved(now);
      setWasUpdateLost(false);
      setOutcome({ kind: 'ok', text: savedText(now.status) });
    } catch (e) {
      if (isAnswerLost(e)) {
        setWasUpdateLost(true);
        setOutcome(UPDATE_LOST);
      } else if (isPreconditionFailed(e)) {
        const why = wasUpdateLost ? '앞서 보낸 저장이 이미 들어갔거나, 다른 곳에서 이 상품을 먼저 고쳤습니다.' : '다른 곳에서 이 상품을 먼저 고쳤습니다.';
        setOutcome({ kind: 'error', text: `${why} 적은 값은 그대로 있습니다. 저장된 내용을 다시 불러오면 적은 값은 사라집니다.`, action: 'reread' });
      } else explainRefusal(e);
    }
  }

  function explainRefusal(e: unknown) {
    const fields = isProblem(e) && e.status === 422 ? serverFieldErrors(problemName(e)) : {};
    setErrors(fields);
    setOutcome({ kind: 'error', text: Object.keys(fields).length > 0 ? '표시한 칸을 고친 뒤 다시 저장해 주세요.' : saveRefusalText(e) });
  }

  /** 저장된 내용으로 폼을 바꾼다. 읽지 못하면 적은 값을 둔다 */
  async function reread(productId: string) {
    try {
      const now = await queryClient.fetchQuery(productQuery(productId));
      setSaved(now);
      setV(detailToForm(now));
      setErrors({});
      setWasUpdateLost(false);
      setOutcome(null);
    } catch {
      setOutcome({ kind: 'error', text: '저장된 내용을 불러오지 못했습니다. 적은 값은 그대로 있습니다. 잠시 뒤 다시 불러와 주세요.', action: 'reread' });
    }
  }

  const delivery = v.fulfillments.includes('DELIVERY');
  const goods = !v.ticketLinked;
  const isBusy = saving || createdId !== null;
  const submitLabel = submitLabelOf(isBusy, editing !== undefined, v.status);

  return (
    <>
      <section className="col md:hidden" style={{ gap: 12 }} aria-labelledby="h-new-m">
        <h2 className="t-lg" id="h-new-m">
          {editing ? '상품 고치기' : '새 상품'}
        </h2>
        <BigScreenNotice title="상품 만들기·게시는 태블릿이나 데스크톱에서 합니다" />
        <Link className="link-more" href={listHref} style={{ alignSelf: 'flex-start', minHeight: 44 }}>
          상품 목록 보기
          <i className="ic ic-chevron-right" aria-hidden="true" />
        </Link>
      </section>
      <form
        className="card col max-md:hidden"
        style={{ padding: 24, gap: 20 }}
        aria-labelledby="h-new"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void send(save);
        }}
      >
      <div className="row between wrap" style={{ gap: 8 }}>
        <h2 className="t-lg" id="h-new">
          {editing ? '상품 고치기' : '새 상품'}
          {editing ? <span className="sr-only"> · {editing.name}</span> : null}
        </h2>
        <span className="t-xs muted">(필수) 칸을 채워야 게시할 수 있습니다</span>
      </div>

      <NoticeBanner notice={createdStatus === null ? null : { kind: 'ok', text: savedText(createdStatus) }} />

      <div className={GRID}>
        <div className="field">
          <label className="label" htmlFor="p-type">
            상품 유형 (필수)
          </label>
          <FormSelect
            id="p-type"
            value={v.type}
            {...invalidProps('p-type-e', errors.type, 'p-type-h')}
            onChange={(type) =>
              setV((prev) => ({
                ...prev,
                type,
                ticketLinked: type !== 'MERCH',
                fulfillments: type === 'MERCH' ? prev.fulfillments : ['PICKUP'],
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

        <fieldset className="col" style={{ gap: 10 }} aria-describedby={errors.fulfillments ? 'p-ful-e' : undefined}>
          <legend className="label" style={{ marginBottom: 10 }}>
            수령 방식 (필수)
          </legend>
          {(['DELIVERY', 'PICKUP', 'WALLET'] as const).map((f) => (
            <label key={f} className="check-row">
              <input
                className="cb"
                type="checkbox"
                checked={v.fulfillments.includes(f)}
                disabled={!goods && f === 'DELIVERY'}
                onChange={() => set('fulfillments', v.fulfillments.includes(f) ? v.fulfillments.filter((x) => x !== f) : [...v.fulfillments, f])}
              />
              {f === 'DELIVERY' ? '택배 배송' : f === 'PICKUP' ? '현장 수령(공연 당일)' : '월렛 이용권'}
            </label>
          ))}
          {!goods ? <span className="hint">부가 상품은 실물을 보내지 않습니다. 굿즈는 따로 등록하세요.</span> : null}
          <FieldError id="p-ful-e">{errors.fulfillments}</FieldError>
        </fieldset>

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
            onProduction={(productionId) => setV((prev) => ({ ...prev, linkedProductionId: productionId, linkedEventId: '' }))}
            onEvent={(eventId) => set('linkedEventId', eventId)}
          />
        ) : null}

        {delivery ? (
          <>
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
        ) : null}

        <div className="field col-span-2">
          <label className="label" htmlFor="p-opt">
            옵션 <span className="opt">(선택)</span>
          </label>
          <input className="input" id="p-opt" type="text" value={v.options} onChange={(e) => set('options', e.target.value)} aria-describedby="p-opt-h" />
          <span className="hint" id="p-opt-h">
            옵션 이름 뒤에 값을 쉼표로 나눠 적습니다(예: 색상: 인디고, 화이트)
          </span>
        </div>
        <div className="field col-span-2">
          <label className="label" htmlFor="p-desc">
            상품 설명 <span className="opt">(선택)</span>
          </label>
          <textarea className="textarea" id="p-desc" style={{ minHeight: 96 }} value={v.description} onChange={(e) => set('description', e.target.value)} />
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
            {editing ? <option value="HIDDEN">숨김</option> : null}
          </FormSelect>
        </div>
      </div>

      <NoticeBanner notice={outcome} />
      {outcome?.action === 'check-list' ? (
        <Link className="link-more" href={listHref} style={{ alignSelf: 'flex-start' }}>
          상품 목록에서 확인하기
          <i className="ic ic-chevron-right" aria-hidden="true" />
        </Link>
      ) : null}
      {outcome?.action === 'reread' && saved !== null ? (
        <button className="btn btn-outline" type="button" disabled={saving} style={{ alignSelf: 'flex-start' }} onClick={() => void send(() => reread(saved.productId))}>
          <i className="ic ic-refresh" aria-hidden="true" />
          저장된 내용 다시 불러오기
        </button>
      ) : null}
      {createdId !== null ? (
        <p className="t-sm" role="status">
          상품을 저장했습니다. 고치기 화면으로 옮기는 중입니다. <Link href={routes.product(createdId)}>바로 가기</Link>
        </p>
      ) : null}
      <div className="row between wrap" style={{ gap: 12, paddingTop: 16, borderTop: '1px solid var(--border)' }}>
        <p className="t-sm muted grow">{goods ? '게시하면 굿즈 스토어에 바로 보입니다.' : '게시하면 굿즈 스토어와 마이 티켓의 연동 부가 상품에 바로 보입니다.'}</p>
        <div className="row" style={{ gap: 8 }}>
          <Link className="btn btn-ghost" href={listHref}>
            목록으로
          </Link>
          <button className="btn btn-primary" type="submit" aria-busy={isBusy} aria-disabled={isBusy}>
            {isBusy ? <span className="spinner" aria-hidden="true" /> : null}
            {submitLabel}
          </button>
        </div>
      </div>
    </form>
    {isAskingAgain ? (
      <ConfirmDialog
        title="같은 상품이 하나 더 생길 수 있습니다"
        confirmLabel="그래도 만들기"
        onCancel={() => setIsAskingAgain(false)}
        onConfirm={() => {
          setIsAskingAgain(false);
          void send(() => save({ isAgainConfirmed: true }));
        }}
      >
        <p>앞서 보낸 만들기의 답을 받지 못해, 고치기 전 내용의 상품이 이미 만들어졌을 수 있습니다. 지금 저장하면 고친 내용으로 새 상품을 만듭니다. 상품 목록에서 먼저 확인해 주세요.</p>
      </ConfirmDialog>
    ) : null}
    </>
  );
}

function submitLabelOf(isBusy: boolean, isEditing: boolean, status: ProductFormValues['status']): string {
  if (isBusy) return '저장하는 중';
  if (isEditing) return '고치기 저장';
  return status === 'DRAFT' ? '초안으로 저장하기' : '스토어에 게시하기';
}
