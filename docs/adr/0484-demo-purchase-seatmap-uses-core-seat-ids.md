# ADR-0484: 로컬 데모 purchase 좌석맵 판 파일은 core가 매긴 좌석 ID·판 번호를 쓴다

- **상태**: 채택(2026-12-18, 로컬 데모 수동 검수).
- **관련**: [tools/local/demo-seed.mjs](../../tools/local/demo-seed.mjs), [tools/local/demo-seed.test.mjs](../../tools/local/demo-seed.test.mjs), [docs/features/seat-hold.md](../features/seat-hold.md) §2·§10, ADR-0478, ADR-0479.
- **관련 ID**: FR-009, SCR-010, S-T38.

## 맥락

- 로컬 데모에서 좌석을 골라 홀드하면 422 `invalid-seat`로 실패했다.
- core-svc는 파트너가 보낸 좌석맵을 저장할 때 `assignSeatIds`로 모든 좌석 ID를 서버가 새로 매긴 UUIDv7로 바꾼다. 공개 좌석맵 파일과 DB 좌석 ID는 그 값이다.
- 그런데 `demo-seed.mjs`의 `purchaseSeatMapFile`은 같은 회차·좌석에 `demoUuid('seat:{eventId}:{label}')`라는 별도의 결정적 UUID를 만들어 purchase-svc의 `/tmp/seatmaps/{eventId}.json`에 썼다. 그래서 화면이 공개 파일에서 받은 좌석 ID로 보낸 홀드 요청을 purchase-svc가 자기 판 파일에서 찾지 못했다.
- 기존 로컬 데모 LUMEN 공연도 판 2 공개 파일·DB 좌석은 core가 매긴 UUID이고 purchase 판 파일만 다른 UUID를 갖고 있었다.

## 결정

1. **시드는 core가 저장한 배치본을 다시 읽어 purchase 판 파일을 만든다.** `applySeed`는 좌석맵을 새로 PUT한 공연은 그 응답(`SeatMapLayoutView`)을, 이미 배치본이 있는 공연은 `GET /v1/partner/productions/{productionId}/seatmap` 응답을 받아 `syncPurchaseSeatMaps`에 넘긴다.
2. **`purchaseSeatMapFile`은 core 배치본의 좌석 ID·색인·좌표·등급·플래그와 `layoutVersion`을 그대로 쓴다.** 시드의 읽기 쉬운 좌석 ID(`R1-1-1` 등)는 purchase 판 파일의 `label`로 남긴다. core 배치본을 넘기지 않는 옛 호출·시험을 위해 결정적 UUID 경로는 남기되, 실제 `applySeed`는 항상 core 배치본을 넘긴다.
3. **기존 클러스터는 core 배치본을 다시 쓰지 않고 purchase 판 파일만 core 좌석 ID로 다시 쓴다.** 공개 좌석맵 파일은 immutable 판이라 그대로 두고, `/tmp/seatmaps/{eventId}.json`의 좌석 ID·판 번호만 core 배치본에 맞춘다.
4. **데모 시나리오 재생기(`tools/local/demo/runner.mjs`)도 같은 `purchaseSeatMapFile`로 판 파일을 만든다.** S1·S3·S4가 판 파일을 덮어쓸 때도 core 배치본을 먼저 읽어 좌석 ID·판 번호를 맞추고, 시나리오가 직접 고르는 좌석은 표시 이름(`R1-1-9` 등)을 core 좌석 ID로 풀어 요청한다. 재생기가 옛 결정적 좌석 ID로 덮어쓰면 브라우저 홀드가 다시 422 `invalid-seat`로 깨지기 때문이다.

## 버린 선택

- **core가 보낸 사람의 좌석 ID를 그대로 쓰게 한다**: 좌석 ID는 서버가 정하는 값이고 이미 저장된 DB·공개 파일의 UUID와 달라진다.
- **매 시드 적용마다 core 좌석맵을 다시 PUT한다**: 공개 파일의 immutable 판 번호가 올라가고 승인·잠금 규칙과 충돌한다.

## 결과

- 로컬 데모 좌석 화면이 공개 좌석맵 파일에서 읽은 좌석 ID로 홀드 요청을 보내고 purchase-svc가 같은 좌석을 찾는다.
- 새 시드와 기존 LUMEN 공연 모두 공개 좌석맵 파일·core DB 좌석·purchase 판 파일의 좌석 ID가 같아진다.
- 시험은 `demo-seed.test.mjs`가 core 배치본을 넘겼을 때 판 번호·좌석 ID·label·등급이 맞는지 본다.
- 데모 재생기 S1·S3·S4 뒤에도 purchase 판 파일과 공개 좌석맵 파일의 좌석 ID·판 번호가 같아 브라우저 홀드가 유지된다.
- 알림 kind 도우미(`tools/local/e2e/notify-booking-order.mjs`)의 `orderSeatLabels`는 core DB 좌석 행에서 표시 이름을 찾고, 옛 결정적 좌석 ID로 만든 이전 주문도 함께 읽는다.
