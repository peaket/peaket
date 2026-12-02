# F-08-7 데모 재현 측정(2026-12-02 수동 기록)

- **상태**: **촬영본 없음(0개)**. `node tools/local/demo.mjs play --scenarios S1,S7 --video --measure docs/review/measurements/F-08-7-demo.md`를 끝까지 통과시키지 못했다. 이 파일은 `demo.mjs`가 쓴 결과를 사람이 읽기 쉽게 정리한 것이며, A1~A4는 **미통과·미확인**이다.
- **무대**: kind `lane4-demo`, 게이트웨이 19441~19445, Docker Desktop CPU 32·메모리 23.46GiB.
- **명령**: `PEAKET_GATEWAY_BASE_PORT=19441 PEAKET_DEMO_GATEWAY_BASE_PORT=19441 node tools/local/demo.mjs all --skip-build --scenarios S1,S7 --video --keep`.

## 1. 실제로 확인된 것

| 항목 | 결과 |
| --- | --- |
| `demo.mjs doctor` | 통과 |
| `demo.mjs plan --check` | 통과(시나리오 9개, d5 §10.6) |
| 클러스터·시드·마이그레이션 | 통과(콜드 스타트 593초, `all` 1회) |
| S1 화면 | SCR-001 → 002 → 007 → 008 → 010 → 011 → 012 → 013까지 실제 API로 진행 |
| S1 결제·발권 | 첫 `all` 실행에서 `payment-approved`·`wallet-list` 통과(결제 CONFIRMED, ISSUED 표 2장) |
| S1 마지막 | SCR-013의 [이 휴대폰을 입장용으로 등록] locator가 화면 문구와 어긋나 실패 |
| S7 | **통과(1/1)**. 패스키 재인증 origin을 19444로 맞추고 명령 멱등 키·감사 확인을 고친 뒤, 요청자 자기 승인 403·두 번째 승인·감사 기록을 실제 API로 확인 |
| S7 촬영본 | webm 1개(3.4MB, `.cache/peaket-tools/demo-artifacts/2026-12-02T05-02-58-148Z-e60dea9c/video/`) |
| S1 촬영본 | webm 0개(결제가 ACCEPTED에서 멈춤) |
| 전체 | A1~A4 미통과(S1 결제 blocker). A3의 S7 check는 통과 |

## 2. 재시도 중 고친 것

1. **늙은 시드 회차**: 시드가 2026-12-01 회차를 골라 `sale-ended`가 났다. 미래 회차를 고르고 `open_at`을 재생 시각 기준으로 되돌리게 고쳤다(`tools/local/demo/runner.mjs`).
2. **앞 재생의 좌석 홀드·사가 재시도**: `seat_hold`·`seat_sale`·`purchase_quota`·`order_saga_job`을 회차 단위로 지우고 Valkey를 비운다. 그래도 좌석 충돌이 남아 좌석을 `R1-1-9`·`R1-1-10`으로 옮겼다.
3. **결제사**: 데모 이벤트의 `pg_primary`를 비우고 payment-svc 기본값을 `SIMULATOR`로 맞췄다. PORTONE 분기 접수도 추가했다.
4. **Kafka**: `deploy/local/kafka.yaml`을 1Gi→2Gi로 올려 OOMKilled를 막았다. 데모 토픽 9개를 다시 만들었다.
5. **번들 환경**: payment-svc.env에 `PEAKET_KAFKA_BROKERS`가 빠져 결제 결과 소비자가 뜨지 않던 것을 `v1-stage.mjs`에서 보강했다.

## 3. 남은 blocker

- **S1 결제 확인**: 마지막 재시도에서 결제 접수는 202·`ACCEPTED`까지 갔으나 90초 안에 `CONFIRMED`로 넘어가지 않았다. payment-svc가 `control.settings` 토픽에서 `Unknown topic or partition`을 반복해 Kafka 클라이언트가 끊기는 상태다. 토픽은 존재하므로, 데모 Kafka 클라이언트/브로커 조합을 더 봐야 한다.
- **S1 입장용 등록**: locator는 [이 휴대폰을 입장용으로 등록] 문구 끝으로 고쳤다. 결제가 `CONFIRMED`로 가야 SCR-013까지 다시 진행할 수 있다.
- **S7**: 해결됐다. identity-svc의 콘솔 출처가 18444로 고정돼 19444 origin과 어긋나던 것을 19444로 맞추고, 명령 멱등 키·감사 비교를 실제 계정 값으로 고쳤다. S7은 `--video`로 1/1 통과했다.

## 4. 판정

- A1(같은 명령 재현): 미통과 — `play`가 끝까지 통과하지 못했다.
- A2(장면 순서): 부분 — 장면표와 `plan --check`는 통과, 영상 대조 없음.
- A3(판정 check): 미확인 — S1·S7 check 미생성.
- A4(영상 파일): 미통과 — webm 0개.
- A5~A8(대본·숫자 카드·PII): 대본 단계 통과. 숫자 카드는 `F-08-7-demo-script.md`에 있다.
- **미통과를 통과로 세지 않는다.** 12-03 문서 우선 마감 원칙에 따라 문서 셋은 닫았고, 영상은 이 blocker 기록과 대본·장면표까지로 이번 몫을 닫는다. 촬영·편집·게시는 소유자·후속 몫이다.
