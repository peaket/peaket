// SCR-015 굿즈 스토어 목록의 주소 값(openapi listShopProducts, FR-015, docs/frontend.md §2.5 '/shop' 행).
// 목록 한 쪽 값·유형 칩·응답 매핑은 entities/product(model.ts)가 맡고, 이 파일은 ?state= 미리보기 여부만 가른다.
// 이 파일은 순수 함수만 둔다(node --test가 바로 불러 본다).
import { firstParam, type SearchParams } from '../../../shared/lib/page-props.ts';

/**
 * 주소의 `?state=`가 미리보기 보드의 상태면 그 값, 없거나 모르는 값이면 undefined(실제 화면).
 * resolvePreviewState는 기본값을 돌려주므로, 미리보기 여부는 이 함수로 가른다.
 */
export function previewStateOf<S extends string>(search: SearchParams, states: readonly S[]): S | undefined {
  const raw = firstParam(search, 'state');
  return raw !== undefined && (states as readonly string[]).includes(raw) ? (raw as S) : undefined;
}
