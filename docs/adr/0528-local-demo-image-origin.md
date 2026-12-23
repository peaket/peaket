# ADR-0528: 로컬 데모의 사진은 게시된 파생본만 읽어 주는 이미지 출처 대역이 낸다

- **상태**: 채택(2026-12-24, 추천 적용).
- **관련**: [ADR-0257](0257-production-images-api-seatmap-import-worker.md), [ADR-0478](0478-local-demo-seatmap-file-and-sale-config-facts.md), [docs/data.md](../data.md) §1 'S3 공개 정적 객체', [docs/infra.md](../infra.md) §3 '로컬 데모 무대', [deploy/envs/local/demo/README.md](../../deploy/envs/local/demo/README.md).
- **관련 ID**: F-07-10, LCH-150.

## 맥락

- 로컬 데모에서 후기 사진을 올리면 `READY`가 되고 로컬 S3(AWS 흉내 서버 moto)에 파일도 생긴다. 그런데 후기 목록이 받는 주소 `https://www.peaket.example:18441/review/{이미지 ID}/240.webp`는 404였다(`docs/review/browser-check/F-07-10/review-photo-2026-12-16.md`).
- 운영에서는 CDN(사용자 가까이에서 파일을 대신 내주는 서버)이 이 자리를 맡는다. 로컬 데모에는 CDN이 없어 웹 앱이 요청을 받고 404를 냈다. 공연 이미지(`production/`)와 홈 배너(`banner/`)도 같은 출처를 쓰므로 같은 문제가 있다.

## 결정

1. **로컬 데모에만 이미지 출처 대역을 둔다.** `tools/local/demo-image-origin.mjs`를 `core` 네임스페이스의 `demo-image-origin` 파드로 띄운다. 새 이미지를 만들지 않고 core-svc 데모 이미지의 node로 돌린다(모의 악성 코드 검사기와 같은 방식).
2. **게시된 파생본만 낸다.** core-svc가 공개 위치에 쓰는 키와 같은 꼴의 GET·HEAD만 S3에 묻는다. 검사 전 원본(`quarantine/`), 준비 위치(`staging/`), 버킷 목록, 다른 경로는 S3에 묻지 않고 404, 쓰기 메서드는 405다. 쿼리와 요청 머리는 S3로 넘기지 않는다. S3 자격 증명이 없어, 이 서버가 틀려도 비공개 객체는 S3의 버킷 정책이 거절한다.
3. **`www`에 `demo-www-images` 라우트를 더한다.** `tools/local/demo-objects.mjs`가 데모 객체를 만들 때만 붙인다. 운영 정의인 `deploy/gateways`와 그 생성 파일은 바꾸지 않는다. 스크립트도 `PEAKET_ENV`가 `local`·`ci`가 아니면 뜨지 않는다.
4. **게이트웨이 정규식은 짧게 쓰고, 정확한 꼴은 대역이 본다.** 이미지 ID의 자릿수까지 적은 식은 Envoy가 크기 상한(100)을 넘는다며 거절했고, 그러면 `www` 라우트 설정 전체가 적용되지 않는다(Envoy v1.40.2에서 봄).

## 버린 선택

- **게이트웨이에서 moto로 바로 보낸다**: moto는 서명 없는 버킷 목록도 답하고, `?tagging` 같은 S3 하위 기능이 쿼리로 딸려 간다. 라우트만으로는 쿼리를 막지 못한다.
- **core-svc가 이미지를 내준다**: 운영에 필요 없는 길이 제품 코드에 남는다.

## 결과

- 데모 파드가 하나 는다(CPU 요청 20m, 메모리 상한 128Mi). `demo-status`의 기대 워크로드는 19개다.
- 실제 S3·CDN·접근 권한(IRSA) 확인은 이 결정으로 대신하지 못한다. LCH-150의 T4로 남는다.
