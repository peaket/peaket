# BAT-086 데모 재현 측정

- **커밋**: 0dc92e03d68e5aa0d3b30e0427529904a776693c
- **날짜**: 2026-12-02T08:40:35.087Z
- **PC/OS**: win32 10.0.26200 · Intel(R) Core(TM) i9-14900HX · Node v24.18.0 · Playwright tools/web-checks 1.64.1
- **도구 판**: node v24.18.0 · docker Docker version 29.8.1, build 4a63305 · kind kind v0.33.0 go1.26.7 windows/amd64 · kubectl v1.36.1 · helm v3.22.1+gd6c1a0e · playwright 1.64.1(tools/web-checks)
- **명령**: `PEAKET_GATEWAY_BASE_PORT=19441 node tools/local/demo.mjs all --skip-build --scenarios S1,S7 --video --keep --measure docs/review/measurements/F-08-7-demo.md`(도구가 적는 기본 명령에 실제 인자를 더했다)
- **콜드 스타트**: 867초 (명령 시작 ~ 첫 화면)
- **전체 시간**: 993초 (명령 시작 ~ 재생 끝)
- **정리**: 남김(--keep)
- **결과**: 통과

## 시나리오별

| # | 시나리오 | 시작 | 끝 | 걸린 시간 | 결과 | 실패 단계·까닭 |
| --- | --- | --- | --- | --- | --- | --- |
| S1 | 지민 씨의 하이브리드 공연 예매(E-1) | 2026-12-02T08:38:14.740Z | 2026-12-02T08:39:08.141Z | 53초 | 통과 | — |
| S7 | T=0 관제 | 2026-12-02T08:39:08.141Z | 2026-12-02T08:40:34.783Z | 87초 | 통과 | — |

## 영상

| 시나리오 | 파일 | 크기 | 재생 길이 |
| --- | --- | --- | --- |
| S1 | `.cache/peaket-tools/demo-artifacts/2026-12-02T08-38-14-040Z-c2b00a35/video/page@06230398cccec6ba6e31ac60d6a2cca3.webm` | 469,240 bytes(0.45MB) | 53초 |
| S7 | `.cache/peaket-tools/demo-artifacts/2026-12-02T08-38-14-040Z-c2b00a35/video/page@db2c6eac17460ffdde398f8861f3eaf0.webm` | 4,591,978 bytes(4.38MB) | 87초 |

- 두 파일 모두 0바이트가 아니고 실제 재생이 담겼다. 원본 합계는 **2분 20초**다.
- A4의 3~8분은 **편집·내레이션을 더한 최종본**의 조건이다. 이번 촬영본만으로 A4를 통과로 세지 않는다.

## 판정 check

- **S1 4/4**: `seat-hold-2`(2석), `payment-approved`(CONFIRMED), `wallet-list`(새 ISSUED 2장), `ticket-qr`(기기 등록 201 · QR 857칸 · 대체 글에 ticketId).
- **S7 3/3**: `self-approval-403`(요청자 자기 승인 403 `command-requester-cannot-approve`), `second-approval-ok`(두 번째 commander 200), `audit-entry`(COMMAND_CREATED·COMMAND_APPROVED, 요청자≠승인자).

## A1~A4

| ID | 판정 | 근거 |
| --- | --- | --- |
| A1 | **통과** | 같은 `all --scenarios S1,S7` 명령으로 재현했고 **2/2 통과·끝 코드 0**(993초, 무대 이미지 싣기 포함). |
| A2 | **통과(재생 순서)** | `node tools/local/demo.mjs plan --check`가 "시나리오 9개가 정본 d5 §10.6과 같다"를 냈다. 재생 순서는 S1→S7이고 두 원본에 화면 전환이 남았다. |
| A3 | **통과** | S1 4/4·S7 3/3 check가 모두 만들어졌고 위 값으로 통과했다. |
| A4 | **부분(촬영본 있음)** | webm 2개(0.45MB·4.38MB)가 0바이트가 아니다. 원본 2분 20초라 3~8분 하한은 편집·내레이션을 더한 최종본에서 확인한다. **A4를 통과로 세지 않는다.** |

## 이번에 고친 것(재현에 필요)

1. **결제사 파트너 등록 복구**: `demo-postgres`가 emptyDir이라 무대를 다시 올리면 결제 DB만 비고 pg-simulator의 포트원 파트너는 남아 409가 났다. payment-svc가 409를 만나면 결제사에서 기존 파트너를 조회해 계좌(은행·끝 4자리·예금주)가 같을 때만 이어 쓴다(`cd2340aae`).
2. **좌석 판 번호 일치**: 데모가 FLUSHDB로 좌석 Redis를 비우면 다시 만들기가 DB 판 번호를 올리는데, 주문 접수는 Redis 판 번호를 쓰고 Saga 예약은 DB 판 번호를 대조해 `GEN_CHANGED`로 끝없이 다시 했다. 다시 만들기가 끝난 뒤(세대 올리기 감시가 지나간 뒤) DB 판 번호를 Redis에 맞추고, 결제 접수 직전에 한 번 더 맞춘다(`979c7d7f9`).
3. **19441 무대 출처**: 오버레이의 18441~18445 출처를 실제 포트로 덮고(identity·ticket·realtime·core·console-host), 웹 CSP `connect-src`를 `PEAKET_CSP_ORIGINS`로 맞췄다. 웹·관제 콘솔 이미지는 `NEXT_PUBLIC_*`·`PEAKET_OPS_API_ORIGIN`을 19441 포트로 빌드한다(같은 커밋, `apps/console-host/Dockerfile`·`tools/local/demo-images.mjs`).
4. **데스크톱 기기 등록**: 데스크톱은 큰 등록 버튼을 누른 뒤 안내 카드의 (그래도 이 기기에 등록)을 한 번 더 눌러야 POST가 나간다. 재생기가 두 단계를 누른다(`979c7d7f9`).
5. **openssl PATH**: 무대가 게이트웨이 rate-limit Redis TLS 인증서를 만들 때 `openssl`이 필요하다. 재현 명령에 Git `usr/bin`을 PATH에 둔다.

## 남긴 것

- S1·S3·S4·S6은 구매 세션 서명(ECDH+HKDF)으로 실제 API와 데모 PG 시뮬레이터를 끝까지 부른다.
- S2는 대기열 Redis notice를 데모 전용으로 매진으로 바꾸고(공개 API에 재고 0 쓰기가 없다) 매진 화면의 [취소표 알림 받기] 실패·[다시 시도] 문구를 재생한다. 취소표 알림 신청 API는 제품에 없다(404).
- S3는 실패·결과 불명 주문을 남기므로 S9가 취소하는 E-1 대신 E-4(팬미팅)에서 돌린다. S9의 일괄 환불을 미완료 주문이 막지 않게 하기 위한 시나리오 분리다.
- S5는 팬 재인증 토큰(identity gRPC IssueReauthToken, act FAN_SENSITIVE·op TICKET_CANCEL)을 발급해 취소 견적·취소 API를 끝까지 부른다. 양도 API는 제품에 없어 화면만 연다.
- S6의 판매 심사 제출 API는 BAT-616으로 들어왔다(develop 병합). 이미지가 병합 전 빌드면 404라 데모 전용 SQL로 sale_review만 SUBMITTED로 두는 분기를 탄다.
- S7은 패스키 재인증(시드 개인키로 WebAuthn assertion) 뒤 요청자 자기 승인 403·두 번째 commander 승인·감사 기록을 본다. S9는 파트너 요청·commander 판정·두 번째 commander 확정·일괄 환불을 본다.
- S8은 보존한 DPoP 기기 키로 기기 등록·승인 로그인·스캔 업로드를 하고, 판정 넷(통과·거부·확인 필요·이상 표시)을 티켓 원장에서 확인한다. 시드 티켓에 게이트 구역이 비어 있어 데모 전용 SQL로 기기 배치 구역을 티켓에 적는다.
- S9의 회차 취소 환불 반복은 합본의 purchase-relay 자식이 돈다(운영은 별도 outbox-relay Deployment).
- S1 홈(/v1/home)은 제품에 없어 500이고, 화면 증거로만 연다(판정 checks에는 넣지 않는다).
- S1은 발권을 팬 월렛 목록(GET /v1/tickets)으로 확인한다(wallet-list: 구매 전에 없던 E-1 ISSUED 표 2장). SCR-013은 그 ticketId 펼침으로 열어 입장용 등록(201) 뒤 회전 QR의 대체 글에 그 ticketId가 있는지 본다(ticket-qr).
- 증거로만 여는 화면(evidenceOnlyScreens): S1 SCR-001, S5 SCR-014·SCR-041, S9 SCR-044·SCR-043. 나머지 화면 방문 실패는 시나리오 실패다.
- 데모 동의 문안 판은 lt-v1-2026-11이다(서버 값과 다르면 422 consent-version-outdated).

> 이 파일은 `node tools/local/demo.mjs all`이 쓴다. 실패한 실행도 지우지 않는다(계획 B14). 비밀·토큰·쿠키는 싣지 않는다(V-T7 ⑥).
