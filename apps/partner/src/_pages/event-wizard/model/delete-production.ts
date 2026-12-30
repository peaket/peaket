// 공연 지우기 실패 → 화면 문구(openapi deletePartnerProduction). 서버의 title·detail 원문은 보이지 않는다.
export function productionDeleteProblemOf(e: unknown): string {
  const p = (typeof e === 'object' && e !== null ? e : {}) as { status?: unknown; type?: unknown; extensions?: { reason?: unknown } | null };
  if (p.type === 'production-approved-not-deletable') return '판매 승인을 받은 적이 있는 공연은 지울 수 없습니다';
  if (p.type === 'production-delete-blocked') {
    if (p.extensions?.reason === 'ELIGIBILITY_LISTS') return '판매 자격 명단이 남아 있습니다. 판매 정책에서 명단을 지우고, 방금 지웠다면 몇 분 뒤 다시 시도해 주세요';
    if (p.extensions?.reason === 'LINKED_PRODUCTS') return '이 공연의 회차에 이어 둔 상품이 있습니다. 상품에서 회차를 먼저 바꿔 주세요';
    return '먼저 정리할 것이 있어 지울 수 없습니다';
  }
  if (p.status === 404) return '이미 지워졌거나 찾을 수 없는 공연입니다';
  if (p.status === 401) return '로그인이 끝났습니다. 다시 로그인한 뒤 지워 주세요';
  return '공연을 지웠는지 확인하지 못했습니다. 공연 목록에서 확인해 주세요';
}
