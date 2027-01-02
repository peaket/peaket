'use client';
// SCR-023 상품 폼의 값과 저장(openapi createPartnerProduct·updatePartnerProduct). 만들기는 멱등 키, 고치기는 판(If-Match)으로 두 번 저장과 덮어쓰기를 막는다.
// 답을 잃은 뒤의 길: 만들기는 같은 내용이면 같은 키로 다시 보내고, 내용이 바뀌었으면 하나 더 생길 수 있다고 먼저 묻는다(계획 MV-12).
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { createProduct, updateProduct, type PartnerProductCreate, type PartnerProductDetail, type PartnerProductUpdateBody } from '@/shared/api/partner-live';
import { isAnswerLost, isPreconditionFailed, isProblem, problemName } from '@/shared/api/problem';
import { productQuery, productSaved } from '@/shared/api/queries/merch';
import { routes } from '@/shared/config/routes';
import { useAttemptKeys } from '@/shared/lib/use-attempt-keys';
import { useSending } from '@/shared/lib/use-sending';
import { forgetCreated, leaveCreated, readCreated } from './created-notice';
import { EMPTY_PRODUCT_FORM, buildProductBody, detailToForm, savedText, saveRefusalText, sellerTodosOf, serverFieldErrors, shapeFieldErrors, type ProductFormErrors, type ProductFormValues } from './product-live';

/** 저장의 결과. action은 사람이 이어서 고를 일이다 */
export interface SaveOutcome {
  kind: 'ok' | 'error';
  text: string;
  action?: 'check-list' | 'reread';
  /** 게시하기 전에 다른 화면에서 마쳐야 할 일 */
  todos?: ReturnType<typeof sellerTodosOf>;
}

const CREATE_LOST: SaveOutcome = { kind: 'error', text: '답을 받지 못했습니다. 상품이 이미 만들어졌을 수 있습니다. 적은 내용 그대로 다시 저장하면 상품은 하나만 만들어집니다.', action: 'check-list' };
const UPDATE_LOST: SaveOutcome = { kind: 'error', text: '답을 받지 못했습니다. 이미 저장됐을 수 있습니다. 적은 값은 그대로 있으니 다시 저장해 주세요.' };

/** editing이 없으면 새 상품이다 */
export function useProductSave(editing?: PartnerProductDetail) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [v, setV] = useState<ProductFormValues>(() => (editing ? detailToForm(editing) : EMPTY_PRODUCT_FORM));
  /** 고치는 상품의 마지막으로 아는 서버 값. 저장할 때마다 새 판으로 바뀐다 */
  const [saved, setSaved] = useState<PartnerProductDetail | null>(editing ?? null);
  const [errors, setErrors] = useState<ProductFormErrors>({});
  const [outcome, setOutcome] = useState<SaveOutcome | null>(null);
  const { isSending, send } = useSending();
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

  async function save({ isAgainConfirmed = false } = {}) {
    if (createdId !== null) return;
    const built = buildProductBody(v, saved);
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
      // 새로 더한 시간대가 서버의 ID를 받아야 다시 저장할 때 또 생기지 않는다
      setV(detailToForm(now));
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
    const name = problemName(e);
    const isSlotInUse = name === 'product-pickup-slot-in-use';
    const fields = isProblem(e) && (e.status === 422 || isSlotInUse) ? serverFieldErrors(name) : shapeFieldErrors(e);
    setErrors(fields);
    if (isSlotInUse) return setOutcome({ kind: 'error', text: '저장하지 못했습니다. 적은 값은 그대로 있습니다. 저장된 내용을 다시 불러오면 적은 값은 사라집니다.', action: 'reread' });
    setOutcome({ kind: 'error', text: Object.keys(fields).length > 0 ? '표시한 칸을 고친 뒤 다시 저장해 주세요.' : saveRefusalText(e), todos: sellerTodosOf(e) });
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

  /** 사진만 바뀐 상품을 받는다. 폼에 적던 값은 그대로 둔다 */
  function acceptPicture(now: PartnerProductDetail) {
    productSaved(queryClient, now);
    setSaved(now);
    setV((prev) => {
      const { imageUrl: _url, imageAlt: _alt, ...others } = prev.attributes;
      const { imageUrl, imageAlt } = now.attributes ?? {};
      return { ...prev, attributes: { ...others, ...(imageUrl === undefined ? {} : { imageUrl }), ...(imageAlt === undefined ? {} : { imageAlt }) } };
    });
  }

  return {
    values: v,
    setValues: setV,
    saved,
    errors,
    outcome,
    isSending,
    send,
    acceptPicture,
    createdId,
    createdStatus,
    isAskingAgain,
    save: () => void send(save),
    /** 하나 더 생길 수 있어도 고친 내용으로 만들겠다고 했다 */
    saveAnyway: () => {
      setIsAskingAgain(false);
      void send(() => save({ isAgainConfirmed: true }));
    },
    stopAsking: () => setIsAskingAgain(false),
    rereadSaved: (productId: string) => void send(() => reread(productId)),
  };
}
