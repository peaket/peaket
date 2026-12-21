// 주문 연락처 상태(SCR-011 예매자 휴대폰·SCR-015 받는 분 연락처, ADR-0503): 주문 서버가 계정에 등록한 휴대폰 번호로 채운다.
// 화면은 프로필의 가린 번호(phoneMasked)를 바꿀 수 없게 보이고, 없으면 [휴대폰 인증](목적 CONTACT)으로 그 자리에서 등록한다.
// 프레임워크를 모르는 순수 함수만 둔다(node --test).

export type ContactPhoneState = { kind: 'loading' } | { kind: 'ready'; masked: string } | { kind: 'missing' } | { kind: 'error' };

/** 프로필 응답의 phoneMasked → 연락처 상태. 글이 아니거나 비었으면 등록 번호 없음이다 */
export function contactPhoneStateOf(phoneMasked: unknown): ContactPhoneState {
  return typeof phoneMasked === 'string' && phoneMasked.trim() !== '' ? { kind: 'ready', masked: phoneMasked } : { kind: 'missing' };
}

/** 결제(주문)를 막는 까닭. 번호가 있으면 null */
export function contactBlockReason(s: ContactPhoneState): string | null {
  if (s.kind === 'ready') return null;
  if (s.kind === 'loading') return '연락처를 확인하고 있습니다';
  if (s.kind === 'error') return '연락처를 불러오지 못했습니다. 다시 시도해 주세요';
  return '휴대폰 인증으로 연락처를 등록해 주세요';
}

/** 주문 API가 연락처 때문에 거절한 경우(422 contact-required → 등록 필요, 503 contact-unavailable → 잠시 뒤) */
export function contactProblemText(type: string | undefined): string | null {
  if (type === 'contact-required') return '계정에 등록한 휴대폰 번호가 없습니다. 휴대폰 인증으로 연락처를 등록해 주세요';
  if (type === 'contact-unavailable') return '연락처를 확인하지 못했습니다. 잠시 뒤 다시 시도해 주세요';
  return null;
}

export const CONTACT_FIXED_HINT = '계정에 등록한 번호로 주문 알림을 보냅니다';
