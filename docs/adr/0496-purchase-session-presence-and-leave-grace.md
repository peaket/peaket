# ADR-0496: 구매 세션 화면 프레즌스와 이탈 유예

- **상태**: 채택(2026-12-19, 승인된 구현 계획).
- **관련**: POL-009, ADR-0491, `services/purchase-svc/src/modules/inventory/domain/purchase-session.ts`, `services/purchase-svc/src/modules/inventory/adapters/purchase-session-lua.ts`, `services/purchase-svc/src/modules/inventory/application/session-sweeper.ts`, `apps/web/src/features/purchase-session/controller.ts`, `apps/web/src/_pages/seats/ui/SeatsLive.tsx`, `apps/web/src/_pages/checkout/ui/CheckoutLive.tsx`, `packages/ds/src/components/WebShell/WebShell.tsx`.
- **관련 ID**: FR-008, FR-009, POL-009, NFR-019, SCR-010, SCR-011.

## 맥락

- 사용자가 좌석·결제 화면을 떠나도 구매 세션·홀드·입장 자리가 최대 체류(45분)나 25분 세션 TTL까지 남아 다음 사람의 입장을 막을 수 있다.
- Safari는 다른 문서로 이동할 때 `visibilitychange`가 오지 않고, 모바일·백그라운드 탭은 타이머가 멈추거나 지연된다. 언로드 시점의 `beforeunload`·`unload`는 신뢰할 수 없고, `sendBeacon`은 서명 머리를 싣지 못한다.
- 화면 숨김·탭 닫기·새로고침·결제창 이동은 서로 다르게 다뤄야 한다. 결제 중(Paying)과 결제사 왕복은 이탈로 끊으면 안 된다.

## 결정

1. **명시적 이탈은 즉시 LEFT다.** 좌석·결제 화면의 닫기 버튼은 `WebShellFocusInfo.onClose`로 `DELETE /v1/events/{eventId}/purchase-session`을 먼저 보내고(짧은 상한 뒤) 이동한다. 좌석 → 결제 이동·뒤로 가기·결제창 이동은 이탈로 보내지 않는다.
2. **화면 존재는 서명된 `PUT /v1/events/{eventId}/purchase-session`으로 알린다.** 본문은 `{ visible: boolean }`다. 보이는 동안 클라이언트가 20초마다 하트비트를 보내고, 숨김·`pagehide`에는 `keepalive: true`로 `visible: false`를 best-effort 보낸다. `pageshow(event.persisted)`는 보임으로 복원한다. 클라이언트 타이머는 세션 종료를 정하지 않는다.
3. **서버 시계가 기한을 정한다.** 세션 해시에 `seen`·`away`·`awayUntil`을 둔다. 화면 숨김 유예는 60초, 보이는 화면 하트비트 임대는 90초 [가정]이다. `SessionSweeper`가 유예·임대가 지난 세션을 기존 `LEFT` 사유로 끝내고 홀드 해제·`SESSION_ENDED`·`onEnded` 경로를 그대로 탄다(새 종료 사유 enum을 만들지 않는다). Paying 세션은 프레즌스로 끝내지 않는다. `max`·`sel`이 먼저면 기존 MAX_STAY다.
4. **정리 색인은 프레즌스 알림 때 다음 점검 시각으로 옮긴다.** `SetPurchasePresence`가 `store.presence` 뒤 `SESSION_INDEX.requeue`를 best-effort로 한다. 색인 갱신이 실패해도 세션 상태는 남고 다음 점검에서 다시 본다. 프레즌스 필드가 없는 기존 세션은 롤링 배포 중 오종료되지 않도록 검사를 건너뛴다.
5. **브라우저 기능은 목표 브라우저 공통 부분만 쓴다.** `visibilitychange`, `pagehide`, `pageshow`, 서명된 `fetch(keepalive)`와 서버 하트비트만 의존한다. `beforeunload`·`unload`·`sendBeacon`에 세션 종료를 맡기지 않는다.

## 결과와 한계

- 탭 닫기·충돌처럼 숨김 신호가 서버에 닿지 못한 경우에도 보이는 화면의 임대(90초)가 지나면 세션이 정리된다. 하트비트 하나가 늦으면 90초 안에 다시 확인한다.
- 새로고침은 60초 유예 안이면 세션을 유지하고, 넘기면 새 좌석 화면이 입장 토큰으로 다시 확인받는다. 명시적 닫기는 서버 도달 전에 페이지가 떠도 서버 유예·임대가 안전망이다.
- 결제 중과 외부 결제창 왕복은 서버의 Paying 표시와 최대 체류가 지킨다.
