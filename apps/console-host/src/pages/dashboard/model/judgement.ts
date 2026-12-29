// 위젯 아래 '판단:' 한 줄의 글(F-03-3 OPS-380, docs/design/d5-screen-blueprint.md §7.2 '위젯의 연결 판단' 표, ADR-0069).
// 글은 이 한 곳에 두고 호스트 위젯(ui/live)과 원격 위젯 자리(RemoteWidget)가 함께 쓴다. 운영 명령이 없는 진단 힌트에는 판단 줄이 없다.
const JUDGEMENTS: Record<string, string> = {
  'ops-readiness.checklist': '필수 항목이 하나라도 실패하면 No-Go다. T-20분까지 회복되면 다시 판정하고, 프리워밍이 모자라면 RB-02',
  'ops-budget.journeys': '판단 순서 ②. 최근 변경이면 되돌리기(RB-23) → 명령 1 → 2 → 6 → 3',
  'ops-saturation.summary': "'위험'이면 명령 1로 목표를 낮추고 엔지니어를 부른다",
  'queue-entry-throughput.summary': '기준 밖이면 진입 Degraded 자동 전환을 확인한다. 한 대역에 몰리면 명령 4',
  'queue-file.summary': '게시가 실패하거나 늦으면 엔지니어를 부른다. 난수를 60초 넘게 기다려 순번 섞기가 멈추면 SEV1과 RB-35',
  'queue-cdn-edge.summary': 'CDN 오류가 1%를 넘은 채 1분 이어지면 RB-04(사본 고정은 명령 6). 적중률이 떨어지면 엔지니어를 부른다. 한도 80%를 넘으면 SEV3',
  'providers.summary': '나빠지면 명령 7로 공지하고 엔지니어를 부른다. 본인확인은 저절로 끊기며 안내가 뜬다',
  'errors.summary': '배포 뒤 새 오류가 늘면 되돌리기를 검토하고(RB-23, commander) 엔지니어를 부른다',
  'purchase-payment-budget.summary': '판단 순서 ②. 최근 변경이면 되돌리기(RB-23) → 명령 1 → 2 → 6 → 3',
  'bot-block.summary': '명령 4·명령 5. 실행 뒤 효과 줄을 확인한다',
  'verification.summary': '명령 4·명령 5. 실행 뒤 효과 줄을 확인한다',
  'purchase-funnel.summary': '비율이 기준선의 절반 아래로 떨어지면 처리량 급감 경보가 뜬다. RB-33으로 막힌 단계를 찾고, 최근 변경이면 되돌리고, 원인을 모르면 명령 2',
  'queue-order.summary': '차례 전 입장이 1건이라도 있으면 SEV1(RB-36). 명령 2를 검토하고 엔지니어를 부른다',
  'purchase-pg-status.summary': '임박 원인(SEV2)이면 결제사 상태를 보고 필요하면 명령 1로 목표를 낮춘다. 결제 확정 소요 p99 5초 초과나 서킷 열림이면 RB-07: 명령 6(결제사 전환, 2인). 한도에 가까우면 명령 1',
  'queue-admission-rate.summary': '명령은 없다. 빈자리가 줄면 입장 속도가 저절로 느려진다',
  'rt-sales.summary': '없음(파트너 문의 응대 참고)',
  'ops-control.status': '기대치와 다르면 자동 제어 상태를 보고 명령 1·2',
};

/** 위젯 키의 판단 글. 판단 줄을 두지 않는 위젯(진단 힌트 등)은 undefined */
export function judgementOf(widgetKey: string): string | undefined {
  return JUDGEMENTS[widgetKey];
}
