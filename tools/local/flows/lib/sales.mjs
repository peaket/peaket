// 판매 숫자 읽기: 팔리는 동안은 파트너의 실시간 현황과 관제의 판매 위젯(1분쯤 늦다), 마감한 뒤에는 파트너의 공연 결과와 관제의 공연 리포트.

/** 파트너가 보는 판매·남은 좌석. 집계 저장소가 늦으면(503) 화면처럼 다음 번에 다시 묻게 빈 값을 준다 */
export async function partnerSales(partner, eventId) {
  const { status, body } = await partner.client.call('파트너 판매 현황', `GET /v1/partner/events/${eventId}/live-snapshot`, { expected: [200, 503] });
  return status === 200 ? body : {};
}

/** 관제가 보는 판매 누적. 저장소를 읽지 못하면 error 칸이 온다 */
export const opsSales = async (ops, eventId) => (await ops.client.call('관제 판매 위젯', `GET /v1/ops/widgets/rt-sales.summary?eventId=${eventId}`)).body;

/** 마감한 회차의 파트너 공연 결과. 아직 마감 전이면 undefined */
export async function partnerResult(partner, eventId) {
  const { status, body } = await partner.client.call('파트너 공연 결과', `GET /v1/partner/events/${eventId}/report`, { expected: [200, 404, 503] });
  return status === 200 ? body : undefined;
}

/** 마감 단계마다 공연 리포트가 만들어졌는지(R0~R3). 관제 서버가 마감을 몇 분 안에 알아채고 만든다 */
export const opsReports = async (ops, eventId) => (await ops.client.call('공연 리포트 목록', `GET /v1/ops/events/${eventId}/reports`)).body;
