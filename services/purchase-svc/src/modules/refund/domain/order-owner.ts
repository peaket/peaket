// 그 주문의 결제자인가(docs/features/payment.md §2 '계정을 병합해도', ADR-0566). 주문 행의 계정은 병합해도 고치지 않으므로
// 대표 계정으로 들어온 사람은 흡수된 옛 계정의 주문도 자기 주문으로 다룬다.

/** 계정 묶음(대표 + 흡수). booking MergedAccounts와 같은 꼴이다 */
export interface AccountGroups {
  accountIdsOf(accountId: string): Promise<readonly string[]>;
}

/** 같은 계정이면 묶음을 읽지 않는다. 묶음을 읽지 못하면 던진다(모르면 남의 주문으로도 내 주문으로도 답하지 않는다) */
export async function ownsOrder(payerAccountId: string, accountId: string, groups: AccountGroups | undefined): Promise<boolean> {
  if (payerAccountId === accountId) return true;
  return groups !== undefined && (await groups.accountIdsOf(accountId)).includes(payerAccountId);
}
