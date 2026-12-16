# 브라우저 확인: F-07-10 T2 후기 사진 — kind 데모의 201 READY·TOO_SMALL·사진 표시(2026-12-16)

- 날짜: 2026-12-16
- 커밋: `44bd0a7fc`(LCH-150-scanner-symlink-2026-12-16) + `deploy`·앱 운영 빌드(작업 트리)
- 브라우저: Playwright 1.64.1 번들 Chromium 156.0.8078.4(헤드리스). Claude in Chrome 시험용 프로필 연결이 없어 Playwright로 대신 확인했다.
- 무대: kind `lane4-demo`(게이트웨이 `https://www.peaket.example:18441`~`18445`), `node tools/local/cluster.mjs demo --skip-build`·`demo-seed --apply` 뒤. 이미지 14개(앱·서비스·image-worker)와 moto S3(`peaket-local/aws`), 모의 악성 코드 검사기(100ms watch), PostgreSQL·Valkey·Kafka를 실제로 띄웠다.
- 계정·자료: 팬 `jimin`(`demoAuth('fan','jimin')`, 계정 `01a27d5c-a134-7351-89ec-c89b46594ade`), 공연 `LUMEN 콘서트 2026 서울` 회차 `01a27d5c-ad12-75ae-b55c-d3b69fd8a7bf`. 합성 후기 `f0710000-…-0001`(jimin, 기존 사진 0장)를 core DB에 시험용으로 넣었다(코드·커밋 아님).
- 화면: `/events/{eventId}?review=new` → `후기 고치기` 모달(자격 `ALREADY_WRITTEN`으로 기존 후기 불러오기).

| 시나리오(근거 ID) | 결과 | 본 것 | 콘솔·요청 오류 | 캡처 |
| --- | --- | --- | --- | --- |
| 1. 1×1 PNG 올리기(토막) | 통과 | `POST /v1/review-images` **422**, 본문 `reason: TOO_SMALL`. 모달 사진 칸에 "사진이 너무 작습니다. 짧은 변이 320px 이상인 사진을 올려 주세요"가 보이고 [다시 시도]가 없다 | 콘솔에 422 응답 오류(의도한 거절), CSP frame-src 경고(기존) | 저장소 밖 임시 `wave4-lch150-tiny.png` |
| 2. 360×360 PNG 올리기 | 통과 | `POST /v1/review-images` **201**, `{ imageId: '01a27d5d-76f8-71ca-8a3e-f33e4eca4fdf', status: 'READY', thumbnailUrl: 'https://www.peaket.example:18441/review/01a27d5d-…/240.webp' }`. 모달에 미리보기 `<img>` 1장. core DB `review_image` = `READY`, `width 360`, `height 360`, `thumb_key`=`review/…/240.webp`, `view_key` 같은 값. moto `peaket-image/review/…/240.webp` **200**(188B, 360px라 1280 파생본 없음), 태그 `GuardDutyMalwareScanStatus=NO_THREATS_FOUND`. `image_job` `DONE`/`ACCEPTED` | 없음(요청 201) | 저장소 밖 임시 `wave4-lch150-ready.png` |
| 3. [고치기] 저장 | 통과 | `PATCH /v1/reviews/f0710000-…-0001` **200**, 화면 알림 "후기를 고쳤습니다" | 없음 | 저장소 밖 임시 `wave4-lch150-saved.png` |
| 4. 공연 상세 후기 목록의 사진 표시 | **실패(남은 것)** | `?reviews=all`의 후기 카드에 사진(`<img src="https://www.peaket.example:18441/review/01a27d5d-…/240.webp">`, 2장)은 있으나 `GET …/review/01a27d5d-…/240.webp`가 **404**이고 `naturalWidth 0`이다. 로컬 데모의 게이트웨이·웹에 공개 `/review/*` 서빙 경로가 연결되어 있지 않다(같은 객체는 moto에 200으로 있다) | 콘솔 404 한 건 | 저장소 밖 임시 `wave4-lch150-list.png` |
| 5. 모의 악성 코드 검사기 | 통과(고침 뒤) | `LCH-150-scanner-symlink-2026-12-16` 전에는 ConfigMap 심링크 경로 때문에 `mock-malware-scanner`가 종료 0으로 끝나 `deploy/mock-malware-scanner`가 rollout 되지 않았다(파드 `Completed`, 재시작 4). `isEntryPoint`를 실경로 비교로 고친 뒤 파드 `1/1 Running`, 로그 `{"event":"mock_malware_scan","tagged":1}`, 위 객체 태그 `NO_THREATS_FOUND` 확인. `node --test tools/local/mock-scanner-args.test.mjs` 3/3 | 없음 | 없음 |

## 실패와 확인 못 함

- **4번 공개 사진 표시**: 로컬 데모에 `/review/*` 공개 파생본 서빙 경로가 없어 목록의 사진이 404로 그려지지 않는다(모달 미리보기는 업로드 직후 보였다). T2의 '사진 표시'를 완전히 닫으려면 로컬 데모에서 moto의 `review/{imageId}/240.webp`를 내보내는 경로를 정하고 시험해야 하며, T4는 실제 S3·CDN·IRSA다. 그래서 LCH-150 줄은 체크하지 않는다.
- `Claude in Chrome` 시험용 프로필·실기기 없음.
- 422·404 응답은 시나리오에 따른 정상 거절·남은 결함이며, CSP `frame-src` 경고는 이전 기록과 같은 기존 경고다.
