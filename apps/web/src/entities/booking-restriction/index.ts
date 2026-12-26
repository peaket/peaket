// 내 예매 제한의 값과 글(ADR-0213 결정 2·3). 제한을 받아 오는 훅은 불러오기만 해도 가게를 만들므로 browser.ts로 따로 가져간다(첫 화면 JS 예산)
export { restrictionCta, restrictionGate, toRestriction, type Restriction, type RestrictionState } from './model.ts';
