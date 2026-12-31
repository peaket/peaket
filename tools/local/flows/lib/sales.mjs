// 판매 현황 읽기: 파트너 콘솔의 실시간 판매 현황과 관제 대시보드의 판매 위젯. 둘 다 1분쯤 늦은 집계다.

/** 파트너가 보는 판매·남은 좌석. 집계 저장소가 늦으면(503) 화면처럼 다음 번에 다시 묻게 빈 값을 준다 */
export async function partnerSales(partner, eventId) {
  const { status, body } = await partner.client.call('파트너 판매 현황', `GET /v1/partner/events/${eventId}/live-snapshot`, { expected: [200, 503] });
  return status === 200 ? body : {};
}

/** 관제가 보는 판매 누적. 저장소를 읽지 못하면 error 칸이 온다 */
export const opsSales = async (ops, eventId) => (await ops.client.call('관제 판매 위젯', `GET /v1/ops/widgets/rt-sales.summary?eventId=${eventId}`)).body;
