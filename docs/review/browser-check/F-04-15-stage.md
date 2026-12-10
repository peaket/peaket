# 브라우저 확인: F-04-15-stage SCR-046 부정 예매 조치 승인

- 날짜: 2026-12-10
- 커밋: 44256cd33
- 브라우저: Playwright 1.64.1 Chromium 156.0.8078.4(headless, 새 시험 프로필, 시간대 UTC). 이 세션에 연결된 Chrome 158 확장은 기본 사용자 데이터 폴더(`C:\Users\ghwnd\AppData\Local\Google\Chrome\User Data`)로 떠 있어 시험용 프로필인지 확인할 수 없었다. 개인 로그인 프로필을 쓰지 않기 위해 그 브라우저로는 로컬 무대도 열지 않았고, 같은 시나리오를 Playwright 새 프로필로 확인했다(아래 '못 함(연결 없음)').
- 환경: 로컬 실행, 실제 ops-svc·identity-svc·PostgreSQL 18·Valkey 8.1·합본(queue·purchase·admission·payment) 무대(`PEAKET_CONSOLE_STAGE_FRAUD=1`)와 운영 빌드 콘솔(`http://localhost:4280`), 무대 제어(`http://127.0.0.1:4281`). 합성 데이터 시드는 `bc-f0415-stage`·`bc-f0415-s1`~`s4`(합성 `FRAUD_ACTION`, `restrict`·`own`).
- 범위: SCR-046. 시험 ID LCH-310-S ⑬·⑯·⑰, C-T64·C-T66·C-T73(대조). 장부는 `F-04-15` 12항목.

| 시나리오(근거 ID) | 결과 | 본 것 | 콘솔·요청 오류 | 캡처 |
| --- | --- | --- | --- | --- |
| 첫 열람·사건 요약·KST(SCR-046, LCH-310-S ⑬, C-T66) | 통과 | 목록에서 승인 업무를 찾아 상세를 열었다. 요약에 `구매 7 / 한도 2`·`보통`·`기기·결제 수단`이 보였고 서버 기본값(`한도 4`·`높음`)은 없었다. `요약을 처음 연 시각`이 DB `approval_summary_view.first_viewed_at`의 KST `12/10(목) 20:37 KST`와 같았고, 요청·승인 기한도 DB의 KST `12/10(목) 00:30`·`12/13(일) 00:30`과 같았다(브라우저는 UTC, 시드 시각의 UTC 날짜와 KST 날짜가 다르다). 새로 고침 뒤에도 같은 시각이었고 열람 행은 1개였다. 사건 작업대 링크는 없었다(조사관 지정 없음) | 없음 | 없음 |
| 409 다시 불러오기(SCR-046, LCH-310-S ⑯, C-T73) | 통과 | 상세를 연 뒤 그 사람의 `approval_summary_view` 행을 지우고(장애 주입) 이유를 적어 승인 → 재인증(비밀번호·TOTP·가상 패스키) → 승인 POST 409. 경고 `사건 요약을 연 기록이 없어 승인하지 못했습니다. 요약을 다시 불러온 뒤 승인해 주세요`와 `요약 다시 불러오기` 단추가 보였다. 누르면 첫 열람 시각이 지운 때(`20:38:00.457Z`)보다 뒤인 `20:38:30.540Z`(KST `12/10(목) 20:38`)로 새로 보였고, 판단 이유 글은 그대로 남았다. 다시 승인+재인증 → 200, 서버 `DONE`, 요청 줄 `승인됨` | 일부러 낸 승인 POST 409 하나만 그 경로로 허용. 그 밖 없음 | 없음 |
| 재인증·범위 줄여 승인 → 완료(SCR-046, LCH-310-S ⑰, C-T66) | 통과 | 계정 1을 빼도 승인 단추가 켜져 있었고, 계정 2까지 모두 빼면 `모두 빼려면 반려해 주세요`와 함께 꺼졌다. 계정 1을 되살려 승인 → 재인증(비밀번호·TOTP·가상 패스키) → `DONE`. 결과 안내 글이 이용 제한 걸기 글(`승인하면 탈퇴 대조값을 남기고 대기열·구매 두 곳에 예매 제한을 겁니다. 세 곳 반영이 끝나야 완료입니다`)이고 표 취소 글은 없었다. 사건 기록의 판단 이유·뺀 계정·첫 열람 시각이 화면과 같았고, 남은 계정만 identity hold `RESTRICTED`·`PURCHASE:APPLIED,QUEUE:APPLIED`, 뺀 계정은 0이었다 | 없음 | 없음 |
| 요청자 본인(SCR-046, C-T64) | 통과 | 요청자 본인이 연 `own` 업무에서 승인 단추가 꺼지고 `요청한 분은 승인할 수 없습니다`가 보였다. `approval_summary_view` 행은 0이었다 | 없음 | 없음 |

## 실패와 확인 못 함

- **실패: 없음.**
- **실제 Chrome 확장 확인: 못 함(연결 없음).** 이 세션에 Chrome 확장(Chrome 158)은 연결되어 있었지만, 실행 중인 Chrome이 기본 사용자 데이터 폴더를 쓰고 별도 시험용 프로필 인자가 없어 시험용 프로필로 확인할 수 없었다. 개인 로그인 프로필을 쓰지 않기 위해 그 브라우저로 로컬 무대도 열지 않았고, 같은 시나리오를 Playwright Chromium 새 프로필(UTC)로 확인했다. 다음에 시험용 프로필이 연결된 턴에 다시 눌러 본다.
- **실제 OS 패스키 창: 확인 못 함(패스키).** 재인증의 패스키 단계는 Chromium CDP 가상 인증기(WebAuthn)로 마쳤다. 브라우저·운영체제가 띄우는 실제 패스키 창은 확장·Playwright가 다루지 못해 보지 못했다. 이 단계의 재인증·승인 경로는 이 무대 시험 `console-fraud` ⑰·⑱(7/7)과 ops 통합 `LCH-310-S ⑦`(13/13), 기존 I-T53이 본다.

## 실행 기록

- **게이트(무대 시험 ID 대조)**: `node tools/ci/trace-check.mjs --ids "C-T64,C-T65,C-T66,C-T68,C-T73,LCH-310-S" --report <ops 통합 JSON> --report tools/web-checks/reports/console-fraud.junit.xml` → `대조 통과: ID 6개(시험 20개를 봄)`(C-T64 2·C-T65 1·C-T66 2·C-T68 1·C-T73 4·LCH-310-S 13).
- **장부**: `node tools/ci/ledger.mjs --batch F-04-15 --require` → 12항목, 자동 시험 12, ID만 0, 빈칸 0, `장부 확인 통과(미검증 0, 다른 단계 0)`.
- **통합**: `corepack pnpm --filter @peaket/ops-svc test:integration test-int/fraud-approval-roundtrip.int.test.ts --reporter=json --outputFile=<임시>` → 13/13 통과(위 대조 보고서).
- **무대**: `tools/web-checks`에서 `PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=lane-browser-f0415-stage pnpm run console-fraud` → 7/7 통과(7.9분, ⑬~⑲). Windows에서 Playwright가 무대를 내리며 남긴 `gate-f034-*` 컨테이너를 지운 뒤, 같은 무대를 `PEAKET_CONSOLE_STAGE_FRAUD=1`로 손으로 다시 띄워 브라우저 확인을 했다.
- **브라우저 확인**: 임시 Playwright 대본으로 위 네 시나리오를 눌렀다(4/4 통과). 대본은 저장소에 커밋하지 않고 지웠다.
- **정리**: 무대를 내리고 `gate-f034-*` 컨테이너를 지웠다(남은 컨테이너 0, 4280·4281 리스너 0). 브라우저 탭 0, Docker 잠금 `docker`는 놓았다. 캡처는 실패가 없어 만들지 않았다.
