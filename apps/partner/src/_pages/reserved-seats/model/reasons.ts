// 유보 사유의 이름과 규칙(docs/features/reserved-seats.md §2). 매표소가 파는지, 초대권으로 쓸 수 있는지는 서버가 마지막으로 가른다.
import type { CreatePartnerEventReservedSeatsBodyReason } from '@peaket/api-client/model';

interface ReasonRule {
  value: CreatePartnerEventReservedSeatsBodyReason;
  label: string;
  /** 매표소가 열리면 저절로 풀려 현장에서 팔린다 */
  soldAtBoxOffice: boolean;
  invitable: boolean;
}

export const RESERVE_REASONS: readonly ReasonRule[] = [
  { value: 'PROMOTER', label: '기획사 보유', soldAtBoxOffice: true, invitable: true },
  { value: 'ON_SITE', label: '현장 판매용', soldAtBoxOffice: true, invitable: true },
  { value: 'GUEST', label: '관계자·초대', soldAtBoxOffice: false, invitable: true },
  { value: 'GROUP', label: '단체 협의', soldAtBoxOffice: false, invitable: true },
  { value: 'OBSTRUCTED_VIEW', label: '시야 제한', soldAtBoxOffice: false, invitable: true },
  { value: 'EQUIPMENT', label: '장비·무대', soldAtBoxOffice: false, invitable: false },
  { value: 'OTHER_OUTLET', label: '다른 예매처 몫', soldAtBoxOffice: false, invitable: false },
  { value: 'OTHER', label: '기타', soldAtBoxOffice: false, invitable: true },
];

const ruleOf = (reason: string) => RESERVE_REASONS.find((r) => r.value === reason);

/** 앞으로 늘 수 있는 값이라 모르는 사유도 이름이 있다 */
export const reasonLabelOf = (reason: string): string => ruleOf(reason)?.label ?? '그 밖의 사유';

export const isInvitable = (seat: { reason: string; invited: boolean }): boolean => !seat.invited && ruleOf(seat.reason)?.invitable !== false;

export const reasonHintOf = (reason: string): string =>
  ruleOf(reason)?.soldAtBoxOffice ? '매표소 판매를 여는 동안 저절로 풀려 현장에서 팔립니다.' : '매표소가 열려도 팔지 않습니다. 팔려면 직접 풀어 주세요.';
