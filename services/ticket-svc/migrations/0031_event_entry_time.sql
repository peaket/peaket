-- 회차의 공연 시작과 입장 시작(ADR-0531). 소유권 동결·양도 마감·부정 예매 잠금 풀기·입장용 키 교체가 이 시각을 본다.
-- 표마다 두지 않는다: 연기와 입장 시각 고침이 한 줄만 바꾸고, ticket의 행 트리거(0020)를 회차 전체에 돌리지 않는다.
-- - 발권이 첫 줄을 만들고, 배경 작업이 core-svc 판매 설정에서 빈 칸을 채우고 바뀐 값을 받는다(checked_at 차례).
-- - postponed_at이 있으면 starts_at은 연기로 바뀐 시작이다. core 사본의 옛 시작으로 덮지 않는다.
-- - 아직 모르는 칸은 null이고, 판정은 모를 때 닫힌 쪽을 쓴다(domain/entry-time.ts).
CREATE TABLE IF NOT EXISTS event_entry_time (
  event_id uuid PRIMARY KEY,
  starts_at timestamptz,
  entry_opens_at timestamptz,
  postponed_at timestamptz,
  checked_at timestamptz
);

-- 기존 회차(배포 때 한 번). 입장 시작은 배경 작업이 채운다.
INSERT INTO event_entry_time (event_id, starts_at)
SELECT event_id, min(event_starts_at)
FROM ticket
GROUP BY event_id
ON CONFLICT (event_id) DO NOTHING;
