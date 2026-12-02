# F-08-7 데모 재현 측정(촬영 전 자리, 2026-12-02)

- **상태**: **촬영본 없음**. 2026-12-02에 `node tools/local/demo.mjs play --scenarios S1,S7 --video --measure docs/review/measurements/F-08-7-demo.md`를 돌리지 않았다. 이 파일은 그 명령이 촬영 뒤 덮어쓸 자리이고, 지금은 측정값이 없다.
- **왜 비었나**: 이 세션은 무대를 새로 띄우지 않았다(`up`·`seed`·`play` 미실행). 로컬 `lane4-demo`는 워크로드 15개가 준비된 상태지만 이미 다른 데모가 쓰는 무대라 쓰지 않았다. 데모 S1은 F-08-8 기록대로 `node tools/local/demo.mjs up`의 `pnpm --filter @peaket/queue-room build`(Vite/rolldown) 실패로 시작이 막혔고, 2026-11-25 Dockerfile 수정 뒤 재시도에서도 SCR-001 HTTP 500·SCR-007 본문 없음으로 실패했다. 라우팅 고침(`6df517fc1`) 뒤 `/events/{id}` 200만 확인했고 S1 전체 재생은 다시 하지 않았다.
- **현재 blocker**: S1 SCR-001 HTTP 500과 S1 전체 재생 재확인, S7 콘솔 F-03-4 실제 서버 화면 확인, rt 사슬 확인.
- **다음 명령**:

```bash
node tools/local/demo.mjs doctor
node tools/local/demo.mjs up
node tools/local/demo.mjs seed
node tools/local/demo.mjs play --scenarios S1,S7 --video \
  --measure docs/review/measurements/F-08-7-demo.md
node tools/local/demo.mjs down
```

- **통과로 세지 않는다**: 이 파일이 비어 있는 동안 A1~A4는 미통과·미확인이다. 촬영 뒤 `demo.mjs`가 쓴 결과(커밋·날짜·도구 판·콜드 스타트·시나리오별 결과)로 바꾼다.
- 대본·장면표·숫자 카드는 [F-08-7-demo-script.md](F-08-7-demo-script.md)에 있다.

## 2026-12-02 재시도 기록

- `demo.mjs doctor`·`plan --check`는 통과했고, `lane4-demo`에서 S1을 실제로 재생했다. 촬영본은 아직 0개다.
- 재생을 막던 것을 하나씩 고쳤다.
  1. 시드가 늙은 회차를 골라 `sale-ended` → 미래 회차 선택·`open_at` 재설정(`tools/local/demo/runner.mjs`).
  2. 앞 재생이 남긴 `seat_hold`·`seat_sale`·Valkey 좌석 키 → 재생 전 초기화.
  3. 데모 결제사 `PORTONE`과 시뮬레이터 접수 불일치 → 이벤트 결제사 비우기·번들 `payment-svc.env`를 `SIMULATOR`로 맞춤(`tools/local/demo-objects.mjs`).
  4. Kafka 1Gi OOMKilled로 토픽 소실 → `deploy/local/kafka.yaml`을 2Gi로 올림.
- 12-02 오전에 데모 클러스터를 부분 재적용하면서 DB 비밀·사용자가 어긋나 core/ops/purchase가 CrashLoop에 들어갔다. 그래서 `lane4-demo`를 지우고, 코드 갈래가 끝난 뒤 `demo.mjs all --scenarios S1,S7 --video`로 깨끗이 다시 올려 촬영을 재시도한다.
- 그 전까지 A1~A4는 계속 미통과·미확인이다. 실패를 통과로 세지 않는다.
