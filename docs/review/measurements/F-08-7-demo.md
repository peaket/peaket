# F-08-7 데모 재현 측정(2026-12-02 수동 기록)

- **상태**: **S7 통과(1/1, webm 3.4MB), S1 미통과.** 전체 촬영본은 1/2이고 A1~A4는 미통과다.
- **무대**: kind `lane4-demo`, 게이트웨이 19441~19445, Docker Desktop CPU 32·메모리 23.46GiB.
- **명령**: `PEAKET_GATEWAY_BASE_PORT=19441 PEAKET_DEMO_GATEWAY_BASE_PORT=19441 node tools/local/demo.mjs all --scenarios S1,S7 --video --keep`.

## 1. S7 — 통과

- `S7 T=0 관제` **1/1 통과**.
- 확인한 check: 요청자 자기 승인 403, 두 번째 commander 승인 200, 감사 `COMMAND_CREATED`·`COMMAND_APPROVED`(요청자≠승인자).
- webm: `.cache/peaket-tools/demo-artifacts/2026-12-02T05-02-58-148Z-e60dea9c/video/page@3613759eb8a5a31d1dbc9d785e35d058.webm` (3.4MB).
- 고친 것: identity 콘솔 출처를 19444로 맞춤, 명령 `Idempotency-Key`, 감사 비교를 실제 계정 값으로 수정.

## 2. S1 — 미통과

- 첫 `all` 실행에서는 SCR-001→002→007→008→010→011→012→013까지 실제 API로 갔고, 결제 `CONFIRMED`·월렛 ISSUED 2장까지 확인했다. 마지막 [이 휴대폰을 입장용으로 등록] locator만 화면 문구와 어긋나 실패했다.
- locator는 문구 끝(`/이 휴대폰을 입장용으로 등록$/`)으로 고쳤다.
- 이후 전체 이미지 재빌드·재시드에서 **시드가 판매 심사 제출 502**로 실패했다.
  - core 로그: `payout-agency-update-failed` — payment-svc가 pg-simulator에 정산 계좌를 반영하지 못함.
  - 새 E-1 production이 `DRAFT`로 남아 SCR-002가 HTTP 500이다.
- 좌석맵 진단 로그(`좌석맵 판 파일이 없다` + `file`)를 purchase-svc에 추가해 경로를 확인했다. 파일은 `/tmp/seatmaps/<eventId>.json`에 있고 purchase도 같은 경로를 본다. 남은 것은 시드의 판매 심사·정산 계좌 등록이다.

## 3. 판정

| ID | 판정 |
| --- | --- |
| A1 | 미통과 — S1이 끝까지 가지 못했다 |
| A2 | 부분 — 장면표·`plan --check`는 통과, 영상 대조는 S7만 |
| A3 | 부분 — S7 check 통과, S1 check 미생성 |
| A4 | 미통과 — webm 1/2 |
| A5~A8 | 대본 단계 통과 |

## 4. S1을 통과시키는 순서

1. pg-simulator의 포트원 파트너·정산 계좌 등록 상태를 초기화하거나 다시 등록한다(`registerPayoutHolder`·Portone partner 설정).
2. `demo-seed --apply`가 판매 심사 502 없이 끝나 새 E-1이 `APPROVED`가 되게 한다.
3. `demo.mjs play --scenarios S1 --video`를 다시 돌린다. 좌석맵 경로 로그로 남은 문제를 바로 확인할 수 있다.
4. S1·S7을 합쳐 `all --scenarios S1,S7 --video`로 최종 촬영한다.

클라우드 비용은 0원이고, 남은 것은 로컬 데모 시드·payment-svc/pg-simulator 정산 계좌 등록 문제다. **미통과를 통과로 세지 않는다.**
