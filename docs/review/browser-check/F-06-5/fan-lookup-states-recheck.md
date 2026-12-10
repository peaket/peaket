# 다시 확인: F-06-5 SCR-066 상태 화면·열람 접속지(고친 뒤)

- 날짜: 2026-12-04(KST 15:26~15:33)
- 무대: 데모 kind `lane4-demo`(14:58 다시 띄운 무대), 관제 콘솔 `https://console.peaket.example:19444`
- 가지 끝 커밋: `claude/wave-cs-14c342` `5b545d101`. 이 커밋으로 `peaket/ops-svc:demo`(`8bb979ac72f7`)·`peaket/console-host:demo`(`cccb1692ff03`)·`peaket/bundle:demo`(`6a9cb617b4eb`)를 다시 빌드해 싣고 롤아웃했고, 데모 잡으로 ops 0060·purchase 0048을 올렸다. core-svc는 다시 올리지 않았다(아래 '무대').
- 계정(역할): `daeun`(cs_agent), `sujin`(commander), `seoyeon`(viewer)
- 브라우저·방법: 앞 확인(`fan-lookup-states.md`)과 같다.
- 앞 기록: `docs/review/browser-check/F-06-5/fan-lookup-states.md`(실패 2건), `access-evidence.md` '함께 찾은 결함'(열람 접속지)
- **결과: 통과**. 앞 실패 둘과 접속지 결함이 고쳐졌고 403·404는 그대로 통과다.

## 단계와 결과

| # | 다시 본 것 | 실제 응답·화면 | 결과 |
| --- | --- | --- | --- |
| 1 | 5xx 원천 하나 끊김 | ticket-svc를 replicas 0으로 잠시 멈추고 지민 계정 [티켓] 탭 → `GET …/tickets` **503**, `Retry-After: 1`, `fan-lookup-unavailable` '팬 조회 원천을 잠시 쓸 수 없습니다'. 탭 글 `잠시 뒤 다시 시도해 주세요`·[다시 불러오기]. 같은 때 [주문] 탭은 200. ticket-svc는 곧바로 되살렸다 | 통과(스크린샷) |
| 2 | 410 보존 끝 | 합성 DELETED 계정(`WCS-T4XK`) → 배너 `보존 기간이 끝난 계정입니다 / 탈퇴·보존 기간이 끝나 값을 지웠습니다 이름·휴대폰 번호·이메일은 열 수 없고, 남은 이력만 봅니다.`, 계정 요약 머리에 `탈퇴·보존 기간이 끝나 값을 지웠습니다`, [열람]은 비활성이고 `title`·`aria-describedby`(`fan-reveal-why`)가 같은 글을 가리킨다 | 통과(스크린샷) |
| 3 | 404 | `ZZZ-ZZZZ` → 404 → `찾는 계정이 없습니다` | 통과 |
| 4 | 403 | viewer 깊은 주소 → 403 → `팬 조회를 볼 권한이 없습니다` | 통과 |
| 5 | 열람 접속지 | commander가 시청자 주소 `203.0.113.7`(CloudFront 흉내 `x-forwarded-for`·`cloudfront-viewer-address`)로 화면 [열람]과 API 열람을 한 번씩 → `admin_data_access.source_ip`가 둘 다 **`203.0.113.7`**(앞에는 게이트웨이 파드 `10.244.0.181`). 화면 `열람 사유: … · 15:32 KST` | 통과 |

## 무대(다시 맞춘 것)

- 다시 띄운 무대의 비밀·인증서가 `D:/ticketpass/.cache/peaket-tools/`의 파일과 달라, 작업 폴더의 임시 `.cache` 사본(끝나고 지움)을 클러스터 값(관리 계정 부트스트랩 Secret·게이트웨이 인증서·원본 확인 값·내부 토큰)으로 맞춰 로그인했다.
- bundle `demo-bundle-env`의 purchase-svc.env에 `PEAKET_INTERNAL_TOKEN`을 다시 더했다(앞 기록 '무대 틈'과 같은 틈). gw-ops 라우트는 다시 띄운 무대가 이미 지금 정의와 같아 손대지 않았다.
- core-svc는 다시 빌드했지만 싣지 않았다: 무대의 core DB에 다른 갈래의 `0074_notification_delivery_fallback_channel.sql`이 적용돼 있어 이 가지의 `0074_production_artist_partner_rls.sql`과 번호가 겹치고, 떠 있는 core 이미지에 ops가 부르는 `GetInquiryRecord`가 이미 있다.

## 합성 자료(데모 DB에만)

- identity: DELETED 계정 `2476573c-d1c6-4bc9-8b04-8a8c91e2250c`(`WCS-T4XK`).
- ops: `admin_data_access` 두 행(commander 열람, 접속지 `203.0.113.7`).

## 스크린샷

- `scr066-tickets-503-recheck.png` — 원천을 끊은 때의 [티켓] 탭
- `scr066-retention-ended-recheck.png` — 보존 끝 계정의 안내와 [열람] 비활성 까닭
