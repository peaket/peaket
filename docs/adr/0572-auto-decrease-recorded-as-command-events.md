# ADR-0572: 입장 제어의 자동 감축을 admission-ctrl이 Kafka로 바로 보내 운영 명령 기록에 남긴다(2026-12-25)

- **상태**: 채택(2026-12-25, 소유자 결정 D25-8 나4). [ADR-0340](0340-ops-command-lifecycle-dry-run-expiry-revert-actor-refs.md) 결정 6의 보내는 쪽이다.
- **관련**: [control-tower §4](../features/control-tower.md) 5번, [ADR-0226](0226-aimd-safety-limits-and-control-input-first-implementation.md), `docs/api/asyncapi.yaml` `ops.command-events`
- **관련 ID**: FR-047, C-T79

## 맥락

- 정본은 자동 감축을 모두 행위자 SYSTEM으로 감사 기록에 남기라고 한다. 받는 쪽(ops-svc)은 있었지만 보내는 코드가 어디에도 없었다. 감축은 지표와 로그에만 남았다.
- admission-ctrl에는 데이터베이스가 없다. 다른 서비스처럼 거래와 함께 적어 두었다가 보내는 길(Outbox)을 쓸 수 없다.

## 결정

1. **감축 하나마다 두 건을 한 번에 보낸다.** `AUTO_ACTION`(명령 1, 이전 목표와 새 목표)과 `COMMAND_RESULT`(`ACKED`)다. 감축은 이미 적용됐으므로 결과도 함께 보낸다. 둘은 같은 명령 ID를 열쇠로 써서 차례대로 처리된다.
2. **저장소에 적용된 뒤에만 보낸다.** 더 새 리더에게 밀린 쓰기(FENCED)는 보내지 않는다.
3. **중복 방지 키**는 `admission-ctrl:<회차>:<리더 세대>:<적용 시각>:<까닭>[:<여정>]`이다. 다시 보내도 받는 쪽이 한 번만 적는다.
4. **기록이 감축을 막지 않는다.** 보내기는 리더 주기 밖에서 한다. 실패하면 1초에서 30초까지 간격을 늘리며 12번 [가정] 보내고, 200건 [가정]까지 기다리게 둔다. 그래도 안 되면 버리고 `admission_auto_action_records_total{result="dropped"}`에 센다.
5. **보내지 않는 것 둘.** 운영자가 정한 목표로 줄어든 것(운영자의 명령이 이미 기록에 있다), 그리고 새 목표가 1,000보다 낮은 것이다. 결제사 상한이 아주 낮으면 이런 감축이 생기는데, 받는 쪽의 안전 범위(control-tower §3) 밖이라 보내면 보류 표에 쌓인다. `result="out_of_range"`로 센다.
6. **권한.** admission-ctrl은 `ops.command-events` 하나에만 쓴다. 아무도 쓰지 않던 ops-svc 릴레이의 이 토픽 쓰기 권한은 뺐다.

## 남는 위험

- 파드가 갑자기 죽으면 메모리에 있던 기록은 사라진다. 이때는 지표에도 남지 않고, 감축 로그(`동시 입장 목표를 줄였다`)로만 찾는다. 빠짐없는 기록이 필요하면 대기열 Redis에 감축을 함께 적어 두는 길로 바꾼다.
