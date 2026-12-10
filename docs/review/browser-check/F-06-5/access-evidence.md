# 브라우저 확인: F-06-5 SCR-032 접속기록 점검 탭 이상 건 [근거 보기]

- 날짜: 2026-12-04(KST 09:52~09:57)
- 무대: 데모 kind `lane4-demo`, 관제 콘솔 `https://console.peaket.example:19444`
- 가지 끝 커밋: `claude/wave-cs-14c342` `1c6bf57d9`(ops-svc·console-host 이미지를 이 커밋으로 다시 빌드, ops 마이그레이션 0050~0059 적용, gw-ops 라우트 다시 적용. 자세한 무대 준비는 `docs/review/browser-check/PRF-175/charged-closed-refund.md` '무대 준비'). 제품 코드·계약은 고치지 않았다.
- 계정(역할): `sujin`(commander), `second-commander`(commander, 점검자로만), `minho`(operator), `jun`(cs_lead), `daeun`(cs_agent), `seoyeon`(viewer)
- 브라우저: `tools/web-checks`의 Playwright 1.64.1 Chromium headless 1440×1100, `ignoreHTTPSErrors`, `--host-resolver-rules=MAP *.peaket.example 127.0.0.1`. 관제 요청에는 CloudFront 흉내 머리(원본 확인 값·시청자 주소·`x-forwarded-for`)를 네트워크 단계에서 붙였다.
- 정본·범위: `docs/review/plans/F-06-5.md` '잔여 2026-12-03 — 콘솔 이상 건 근거'(AC-E1~E4)·'OPS-275 마감', ADR-0405 결정 3, d5 §7.5 ⑧ '이상 건 근거(commander만, [ 근거 보기 ]로 펼침)', openapi `getOpsComplianceAccessFindingEvidence`.
- **결과: 통과(화면·API)**. commander가 [근거 보기]를 누르면 근거가 펼쳐지고 가린 대역만 보인다. 그 밖 역할은 탭이 막히고 API는 403이다. 다만 근거에 찍힌 접속 대역이 관리자 접속지가 아니라 게이트웨이 파드 대역이다(아래 '함께 찾은 결함', SCR-066 열람 기록의 결함).

## 이상 건을 만든 길(정본 경로)

1. `sujin`이 SCR-066에서 지민 계정의 [열람]을 사유와 함께 두 번 했다(시청자 주소 `203.0.113.7`, `x-forwarded-for` 같은 값). ops `admin_data_access`에 `VIEW_UNMASKED` 두 행(`9ea7a7fd-…`, `8d8360e6-…`)이 생겼다.
2. ops-svc 파드 안에서 하루 탐지 일회 진입점을 한 번 돌렸다: `node dist/jobs/access-review-sweep.js`, 환경 `PEAKET_ACCESS_REVIEW_REVIEWER=<second-commander>`, `PEAKET_OPS_ALLOWED_IPS=127.0.0.0/8,203.0.113.0/24`(gw-ops 로컬 허용 목록과 같은 값, ADR-0405 결정 2), identity 주소는 이 실행에서만 뺐다(데모에 ACCESS_REVIEWER 지정이 없어서. local의 옛 고정 점검자 환경 값 길). 결과 `SUCCESS`, 이상 건 1, `rulesUnconfigured: [OFF_HOURS]`.
3. 만들어진 것: `access_review` `784bcf41-3874-48ae-8239-baca4c36a38f`(2026-12), `access_finding` `3adb0501-4711-4a9d-ab43-2209c673beb2`(`OUTSIDE_IP`, 대상 sujin), `access_finding_evidence`(2건·합 2·대역 `10.244.0.0/24`), `access_review_run`(CRONJOB SUCCESS 1).

## 단계와 결과

| # | 단계 | 실제 응답·화면 | 결과 |
| --- | --- | --- | --- |
| 1 | commander 목록 | `/compliance?tab=access-reviews` → `GET /v1/ops/compliance/access-reviews` 200, `2026-12 · 진행 중` 한 줄 | 통과 |
| 2 | 상세 | `접속기록 정기 점검 2026-12`, 이상 건 `허용 IP 밖 · 2a04fcd7-… · …`·`열림`·`본인`, 본인 건 안내 `본인 접속기록은 다른 commander가 점검하고 종결합니다.` | 통과 |
| 3 | [근거 보기] | 단추 켜짐 → `GET …/access-findings/3adb0501-…/evidence` **200**, 단추가 [근거 접기]로 바뀌고 `aria-expanded="true"`, 펼친 영역 `role="region"`(`허용 IP 밖 이상 건 근거`) | 통과(스크린샷) |
| 4 | 펼친 근거 | `규칙 허용 IP 밖 · 걸린 접속기록 2건 · 대상 건수 합 2건 · 처음 접근 2026-12-04 09:52 KST · 마지막 접근 2026-12-04 09:54 KST · 허용 IP 밖 접속 대역 10.244.0.0/24 · 접속기록 ID 2개 · 근거 갱신 2026-12-04 09:55 KST`, 아래 글 `접속지는 가린 대역(IPv4 /24, IPv6 /48)으로만 보입니다.`, 접속기록 ID는 접힌 목록. IP 원문·사유·대상 계정 없음. 근무 시간 밖 칸은 규칙 설정이 없어(`OFF_HOURS` 미설정) 그리지 않음 | 통과 |
| 5 | operator 화면 | `minho`가 같은 탭을 열면 `접속기록 점검은 commander만 볼 수 있습니다.`이고 목록 호출을 하지 않는다(네트워크 0건) | 통과(스크린샷) |
| 6 | 다른 역할 API | `GET …/evidence`: operator·cs_lead·cs_agent·viewer 모두 **403**, commander 200·`Cache-Control: no-store` | 통과 |
| 7 | 없는 이상 건 | `GET …/access-findings/00000000-…/evidence` → **404** `not-found` | 통과(API) |

## 함께 찾은 결함

- **열람 접속기록의 접속지가 게이트웨이 파드 주소다.** `admin_data_access.source_ip`가 두 행 모두 `10.244.0.181`(gw-ops Envoy 파드)이고, 브라우저가 보낸 시청자 주소·`x-forwarded-for`(`203.0.113.7`)가 아니다. 그래서 이 이상 건(허용 IP 밖)은 실제로는 게이트웨이 대역을 잡은 것이다. 기대: 입구가 한 값으로 다시 쓴 `x-forwarded-for`의 주소(`docs/infra.md` §4.1 '클라이언트 IP', 같은 일을 하는 core `client-ip.ts`·identity `admin-login.controller`의 `clientIpOf`), F-06-5 계획 §1·§9.1의 '열람 사유·접속지 기록'. 실제: `services/ops-svc/src/modules/fan-lookup/inbound/ops-fans.controller.ts` 111행이 `req.ip`(연결 상대)를 넘긴다. 운영에서도 게이트웨이·메시 뒤라 같은 값이 될 것으로 본다(데모 확인만). 재현: commander로 SCR-066 [열람] → ops DB `select host(source_ip) from admin_data_access`.

## 남은 것

- 근거가 없는 이상 건(수동 검토 건)의 화면 404 글 `이 이상 건에는 자동 탐지 근거가 없습니다(수동 검토 건 등)`은 화면 시험(`OPS-275 ㉑`)에 맡기고 브라우저로는 API 404만 봤다.
- 근무 시간 밖(`OFF_HOURS`) 근거 칸은 근무 일정 설정이 없어 보지 못했다(`<운영 전 지정>`).
- 참고(정본 밖): 관제 머리 배지가 데모 무대에서도 `운영 환경`이라 d5 §7.5 '데모 환경' 상태(자기 점검(시연) 종결)를 이 무대에서는 볼 수 없다(무대가 `PEAKET_ENV=local`). 이상 건 줄의 탐지 시각과 목록의 기한이 ISO 원문(`2026-12-04T00:55:32.029Z`)으로 보인다.
- 합성·실행 흔적: 위 `access_review`·`access_finding`·근거·실행 기록, `admin_data_access` 두 행은 데모 DB에 남아 있다.

## 스크린샷

- `scr032-access-evidence.png` — commander가 펼친 이상 건 근거
- `scr032-access-evidence-operator.png` — operator가 연 접속기록 점검 탭(막힘 글)
