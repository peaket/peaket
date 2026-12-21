# ADR-0478: 로컬 데모 좌석맵 파일은 core-svc 공개 파일 저장소에서 내고, 판매 설정 사실은 core DB에서 읽는다

- **상태**: 채택(2026-12-18, 로컬 데모 수동 검수).
- **관련**: [docs/features/seat-hold.md](../features/seat-hold.md) §4·§10, [docs/features/queue-admission.md](../features/queue-admission.md) §3 '좌석맵 경로', [docs/data.md](../data.md) `q:{event:E}:cfg`·`event_sale_config`, [docs/frontend.md](../frontend.md) §4.2.2, [deploy/envs/local/demo/README.md](../../deploy/envs/local/demo/README.md), [tools/local/README.md](../../tools/local/README.md), ADR-0063, ADR-0260, ADR-0327, ADR-0502.
- **관련 ID**: FR-009, FR-010, FR-042, FR-072, NFR-012, SCR-010, S-T38, S-T41.

## 맥락

- 로컬 데모의 좌석 화면 `/booking/{eventId}/seats`가 "좌석맵을 불러오지 못했습니다"로 멈췄다. 원인은 두 곳이었다.
  1. 입장 확정 응답의 `seatmapLayoutPath`가 비어 있었다. core-svc의 `SALE_CONFIG_FACTS`가 `NoopSaleConfigFacts`로 연결되어 판매 설정 사본(`q:{event:E}:cfg`, `event_sale_config.payload`)에 `layoutVersion`이 빠졌고, queue-svc는 그 값이 없으면 좌석맵 경로를 만들지 않는다.
  2. 좌석맵 파일 자체도 로컬 데모에서 받을 수 없었다. 파일은 core-svc 파드의 공개 파일 저장소(`PEAKET_PUBLIC_FILE_DIR` 아래 `public/v1/events/{eventId}/seatmap-layouts/{판}.json`)에 있었지만, `www` 게이트웨이는 이 경로를 웹 앱과 같은 catch-all 라우트로 보내 Next.js 404가 났다. 운영은 `www` 배포의 S3/CDN 정적 파일(ADR-0063)이지만 로컬 데모에는 그 배포가 없다.
- `PublicFileStore`는 쓰기·지우기만 있고 읽기가 없었으며, `LocalFolderPublicFileStore`의 판 번호 꼴은 9자리까지만 받아 계약의 1~2^32−1 판 번호와 어긋났다.

## 결정

1. **판매 설정 사실은 core DB에서 읽는다.** `DrizzleSaleConfigFacts`가 `OPS_DATABASE`의 `event` 행을 `venue` 행과 잇는다. 직접 선택(`PICK`)이고 공개 위치에 게시한 판(`published_version = layout_version`, 1 이상)만 `layoutVersion`을 싣고, 자동 배정(`AUTO`) 회차는 판이 있어도 싣지 않는다. 같은 규칙을 도메인 `buildEventSaleConfigs`도 지켜 저장소가 넘긴 사실과 무관하게 자동 배정 회차에 좌석맵 판을 싣지 않는다. `CatalogModule`의 DB 조립과 정비 일 `sale-config-publish`가 이 어댑터를 쓴다.
2. **공개 파일 저장소에 읽기를 더하고 core-svc가 좌석맵 파일을 읽어 준다.** `PublicFileStore.get`은 키 그대로 바이트와 정적 머리를 주고, 없으면 `undefined`다. `LocalFolderPublicFileStore`는 `public/`만 읽고 `staging/`은 공개 경로로 찾지 않는다. `SeatmapLayoutFileController`는 `GET /v1/events/{eventId}/seatmap-layouts/{layoutVersion}.json`에서 인증 없이 `application/json; charset=utf-8`과 `Cache-Control: public, max-age=31536000, immutable`로 답하고, 없는 판·틀린 회차/판 꼴·2^32−1 초과 판은 404다.
3. **로컬 데모 `www`에 `demo-www-seatmap` 라우트를 더한다.** `gw-fan`의 `www` 리스너에서 `^/v1/events/[^/]+/seatmap-layouts/[1-9]\d{0,9}\.json$`만 core-svc(8080)로 보낸다. 운영 `deploy/gateways` 라우트·생성 파일은 그대로이고 운영은 www 배포의 정적 파일이 계속 맡는다.

## 버린 선택

- **웹 Next 앱에 좌석맵 파일 서빙 경로를 더한다**: 운영의 좌석맵 파일은 CDN/S3 정적 경로라 제품 코드에 로컬 폴더 서빙 분기를 남기지 않는다. 로컬 데모만의 라우트와 core-svc의 공개 파일 읽기로 충분하다.
- **`QueueSaleConfigStore`의 같은 rev 무시 규칙을 바꾼다**: 같은 rev·낮은 rev로 덮지 않는 규칙은 승인 경합에서 오래된 사본이 새 사본을 이기지 않게 하는 계약이다(ADR-0327). 기존 데모 사본은 rev가 같아 자동으로 덮이지 않으므로, 한 번 `q:{event:E}:cfg`를 지우고 `sale-config-publish`로 다시 쓰는 절차로 맞춘다.

## 결과

- 입장 확정 응답에 `seatmapLayoutPath`가 실리고, 로컬 데모의 좌석 화면이 좌석맵 파일과 스냅샷을 받아 실제 지도를 그린다.
- `layoutVersion` 없이 승인된 기존 회차의 `q:cfg`는 rev가 같아 정비 일이 다시 써도 남는다. 로컬 데모는 해당 키를 지우고 다시 게시했다. 운영에 기존 승인 회차가 생기면 같은 한 번의 다시 쓰기가 필요하다.
