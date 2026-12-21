# ADR-0480: 입장 뒤 창을 닫아 sessionStorage 입장 값이 사라져도 저장한 대기표로 좌석 화면에 돌아온다

- **상태**: 채택(2026-12-18, 로컬 데모 수동 검수).
- **관련**: [docs/frontend.md](../frontend.md) §3.4·§3.12, [docs/features/queue-admission.md](../features/queue-admission.md) §6, `apps/web/queue-room/src/live/store.ts`·`controller.ts`, `apps/web/src/_pages/queue-verify/model/verify-flow.ts`, ADR-0062, ADR-0183, ADR-0207, ADR-0208.
- **관련 ID**: FR-006, FR-008, POL-002, POL-008, Q-T11, Q-T68, S-T28, FE-T6, CRI-010.

## 맥락

- 입장 확정(`ADMITTED`) 결과의 입장 토큰·서버 ECDH 공개키·좌석맵 경로는 탭의 sessionStorage `peaket.admission.{eventId}`에 둔다. 그래서 그 탭을 닫거나 창을 닫으면 입장 값이 사라진다.
- 같은 입장 응답에서 대기 값(`peaket.queue.{eventId}`)은 지운다(ADR-0207 결정 8). 그래서 다시 열면 사는 사람이 다시 줄을 서야 하는데, 서버의 사람별 입장 기록 `q:adm:{pid}:E`가 남아 있어 `POST /entries`가 409 `already-admitted`를 돌려주고 "이미 입장했습니다. 같은 회차에는 다시 줄을 설 수 없습니다" 화면에서 막힌다.
- 서버의 입장 확정은 같은 대기표로 다시 오면 살아 있는 입장 자리의 같은 `jti`로 다시 `ADMITTED`를 준다(ADR-0183 결정 2, 응답을 잃은 재시도와 같은 길). 최대 체류는 45분 [가정]이고 그 안에는 이 길이 열려 있다.

## 결정

1. **입장 성공 때 재입장 대기표를 localStorage에 남긴다.** 입장 토큰은 지금처럼 탭 sessionStorage의 P1 값으로 두고, 입장 확정에 쓴 대기표(`queueTicket`) 또는 로비 참가 토큰(`lobbyToken`)과 입장 토큰의 만료 시각(`purchaseSessionExpiresAt`, 없으면 받은 때 + 45분 [가정])을 localStorage `peaket.queue.{eventId}.resume`에 둔다. 값은 `{queueTicket}` 또는 `{lobbyToken}` 가운데 하나와 `untilMs`·`savedAt`만 둔다. 입장 확정 화면(대기실)과 추가 검증을 마치고 입장하는 화면(SCR-009)이 같은 값을 남긴다.
2. **대기실은 세션이 비었으면 그 대기표로 입장 확정을 다시 받는다.** 대기실 첫 진입(`boot`)에서 sessionStorage 입장 값이 유효하면 지금처럼 바로 좌석 화면으로 간다. 없고 `peaket.queue.{eventId}.resume`이 있으면 `POST …/entries`를 부르지 않고 저장한 대기표로 `POST …/admission`을 한 번 더 보낸다. 200 `ADMITTED`면 받은 입장 값을 그 탭의 sessionStorage에 두고 같은 재입장 대기표의 만료 시각을 갱신한 뒤 좌석 화면으로 간다. 같은 대기표의 살아 있는 자리는 같은 `jti`라 입장 자리를 새로 세지 않는다.
3. **수명과 정리는 서버·로그아웃과 맞춘다.** 재입장 대기표는 만료 시각이 지나거나 저장한 지 2일 [가정]이 지나면 읽을 때 지운다. 입장 확정 403(대기표 무효·중복)·409·410, 회차 대기 값 정리, 로그아웃(기존 `peaket.queue.` 접두 정리) 때도 지운다. 대기실 등록·대기 취소·매진·판매 종료의 기존 정리와 같은 정리다.

## 버린 선택

- **입장 토큰을 localStorage로 옮긴다**: 입장 토큰은 구매 세션 자격(P1)이고 탭을 닫은 뒤에는 탭 단위 자격을 오래 남기지 않는다. 또 첫 사용 기한 5분이 지나면 토큰을 다시 써도 소용없지만, 같은 대기표로 다시 받으면 첫 사용 기한을 새로 받는다(ADR-0183). 그래서 서버가 같은 `jti`로 다시 주는 기존 길을 쓴다.
- **`q:adm`이 있으면 좌석 화면으로 보낸다**: 서버는 입장 토큰 없이 좌석 화면을 열 수 없고, 사람 기록만 보고 아무 요청에나 토큰을 주면 다른 기기·브라우저에서도 입장한 것으로 볼 수 있다. 대기표를 가진 같은 탭·브라우저만 다시 받게 한다.
- **대기 기록을 입장 뒤에도 그대로 둔다**: 대기실 `peaket.queue.{eventId}`는 예상 대기·차례 시각·진행 중 진입 등 다른 값도 함께 있어, 입장 뒤 다시 쓰면 다시 줄 서기 경로로 오해할 수 있다. 대기 기록은 지우고 재입장에 필요한 대기표와 만료 시각만 따로 남긴다.

## 결과

- 입장한 탭·창을 실수로 닫고 같은 브라우저로 다시 접속해도 대기열 화면이 막힌 `already-admitted` 화면 대신 같은 입장으로 좌석 화면에 이어진다.
- 재입장 대기표는 구매 세션 최대 체류(45분 [가정]) 안에서만 쓸 수 있고, 지나면 서버가 410으로 닫으며 다음 새로고침·정리에서 지운다.
- 시험은 대기실 저장소(`live-net-store.test.mjs`), 닫힌 탭 뒤 재입장과 만료(`controller.test.mjs`), 추가 검증 입장(`verify-flow.test.mjs`)이 본다.
