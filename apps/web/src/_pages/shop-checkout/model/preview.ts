// SCR-015 굿즈 주문·결제의 주소 값(d5 §5.15). 실제 화면은 로컬 장바구니로 주문하고,
// `?state=`가 미리보기 보드의 상태일 때만 목업 미리보기(ShopCheckoutPreview)를 그린다.
// 이 파일은 순수 함수만 둔다(node --test가 바로 불러 본다).
import { firstParam, type SearchParams } from '../../../shared/lib/page-props.ts';

/** 주소의 `?state=`가 알려진 미리보기 상태면 그 값, 없거나 모르는 값이면 undefined(실제 화면) */
export function checkoutPreviewStateOf<S extends string>(search: SearchParams, states: readonly S[]): S | undefined {
  const raw = firstParam(search, 'state');
  return raw !== undefined && (states as readonly string[]).includes(raw) ? (raw as S) : undefined;
}

/** 장바구니의 '이 묶음 주문하기'가 넘기는 묶음 id */
export function groupParamOf(search: SearchParams): string | undefined {
  const raw = firstParam(search, 'group');
  return raw !== undefined && raw !== '' ? raw : undefined;
}

/** 장바구니에서 체크한 상품만 주문서에 보인다(주소 ?picked=1) */
export function pickedParamOf(search: SearchParams): boolean {
  return firstParam(search, 'picked') === '1';
}
