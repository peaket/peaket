# ADR-0424: 명령 7 대기실 공지는 접수 때 승인 템플릿의 ko 문구 하나를 고정해 싣는다

- **상태**: 채택(2026-12-04, 감독 결정 — 계획 [docs/review/plans/F-03-5-close.md](../review/plans/F-03-5-close.md) '감독 결정' 1·2·4). [ADR-0365](0365-apply-control-dispatch-version-ledger-receiver-fields-settings-apply-check.md) 결정 2 '바꿈'이 F-03-5로 넘긴 보류(명령 7의 바라는 상태 꼴과 `q:{event:E}:notice` `banner`에 싣는 것)를 닫는다. 2026-12-31 [ADR-0709](0709-next-notice-time-and-group-replies.md)가 바라는 상태에 다음 안내 시각 `nextNotice`를 더했다.
- **관련**: [docs/features/control-tower.md](../features/control-tower.md) §3 명령 7, [docs/data.md](../data.md) §3 `q:{event:E}:notice`, openapi `QueueState.banner`·`listOpsNoticeTemplates`·`updateOpsNoticeTemplate`, `docs/api/proto/peaket/control/v1/control.proto` `CONTROL_KIND_LOBBY_BANNER`, [ADR-0208](0208-queue-room-lobby-tabs-grace-logout.md) 결정 8, [ADR-0340](0340-ops-command-lifecycle-dry-run-expiry-revert-actor-refs.md) 결정 9
- **관련 ID**: OPS-410, C-T29

## 맥락

- 명령 7(대기실 공지)은 운영자가 대기 화면 위에 짧은 안내 글을 띄우는 운영 명령이다. 글은 운영자가 그 자리에서 쓰지 않고, commander가 미리 승인한 '문구 템플릿'(ko·en·ja·zh 네 언어 문구를 담은 틀)에서 고른다(ADR-0365 결정 2 바꿈).
- 받는 쪽(queue-svc)은 제어 gRPC의 바라는 상태(받는 쪽이 맞춰야 할 값, `desiredStateJson`)로 `{"banner": 글 또는 null}` 하나만 받는다. 글은 1~500 코드 포인트, NFC, 제어·양방향 제어 문자가 없어야 한다. 대기 상태 파일 계약(`QueueState.banner`)도 글 하나다. 둘 다 언어를 모른다.
- 템플릿은 네 언어를 갖고, 템플릿 정규화는 탭·줄바꿈·CR을 남긴다. 대기실 화면(`apps/web/queue-room`)은 주소에 로케일이 있어도 글을 모두 한국어로만 그린다.
- 지금까지 ops-svc는 템플릿 저장소를 명령 접수에 잇지 않았고, 보내기도 명령 7의 적용을 일부러 거절했다. 그래서 명령 7은 늘 422였다.

## 결정

1. **대기 화면 공지 칸에는 승인 템플릿의 ko 문구 하나를 싣는다.** 적용(APPLY)의 바라는 상태는 정확히 `{"banner": <글>}`(다른 키 없음), 되돌림·만료는 지금처럼 `{"banner": null}`이다. 받는 쪽·계약·대기실 화면은 고치지 않는다.
2. **글은 접수 때 고정한다.** 명령 7 접수(`POST /v1/ops/commands`와 같은 검사를 하는 미리보기 `POST /v1/ops/command-dry-runs`)가 그 순간 승인된 판의 ko 문구를 읽어 `params.banner`에 넣는다. 보내기·재시도·다시 보내기는 이 글을 그대로 보내고 템플릿을 다시 읽지 않는다. 그래서 같은 판을 다시 보내면 같은 결과(ADR-0365의 멱등)가 되고, 명령 원장에 무엇을 띄웠는지 남는다. 글은 기존 `ops_command.params`(jsonb)에 실려 DB 마이그레이션이 없다.
   - 템플릿이 없거나 승인(APPROVED)이 아니면 지금처럼 422 `invalid-command`, detail `templateId`이고 명령·사건·감사 기록을 남기지 않는다.
3. **요청의 `params.banner`는 받지 않는다.** 서버가 채우는 칸이라 요청에 `banner` 키가 있으면 값과 상관없이 422 `invalid-command`, detail `banner`이다. 이 검사는 템플릿 찾기보다 먼저다. 명령 7 params 전체를 허용 목록으로 닫는 일(ADR-0340 결정 9처럼 모르는 칸 모두 422)은 openapi 설명을 고쳐야 해 이번에 하지 않는다.
4. **실을 글로 바꾸는 규칙.** 대기 화면 공지는 한 줄이고 받는 쪽은 제어 문자를 받지 않으므로 탭·줄바꿈·CR 묶음을 공백 하나로 바꾸고 앞뒤 공백을 지운 뒤 NFC로 맞춘다. 비었거나 500 코드 포인트를 넘거나 다른 제어·양방향 제어 문자가 남으면 접수에서 422 detail `templateId`로 막는다(보내기 FAILED보다 앞에서 막는다).
5. **지금 걸린 템플릿은 고칠 수 없다(409).** 그 템플릿 ID를 쓴 명령 7이 APPROVED·DISPATCHED·ACKED·SUCCEEDED·REVERT_PENDING 가운데 하나면 `PATCH /v1/ops/notice-templates/{templateId}`는 409 `notification-template-invalid-state`이고 판이 오르지 않는다(openapi `updateOpsNoticeTemplate`). 판정은 명령 원장 상태다. FAILED는 넣지 않는다. 실패한 명령이 템플릿을 영영 잠그지 않게 하려는 것이고, 걸린 글은 고정한 사본이라 템플릿을 고쳐도 바뀌지 않는다.
6. **어댑터 자리.** 승인 템플릿 찾기(`StoreLobbyBannerTemplates`)와 걸린 템플릿 판정(`CommandLedgerNoticeUsage`)은 둘 다 공지 템플릿 모듈의 어댑터이고 명령 모듈의 타입만 가져온다(`StoreCancelledEventGuard`와 같은 방향, 모듈 사이 순환 없음). 조립은 AppModule이 한다. 메모리 조립은 템플릿 저장소 하나를 두 모듈이 함께 쓴다.

## 검토한 대안

| 대안 | 낫다 | 걸린다 | 판단 |
| --- | --- | --- | --- |
| 언어별 글을 싣는다(바라는 상태에 네 언어) | 영어·일본어·중국어 이용자가 제 언어로 본다 | queue-svc 받는 쪽·Redis 스크립트·`QueueState` 계약과 생성물·대기실 화면을 함께 고쳐야 하고 1일 넘게 늘어난다. 대기실 화면은 아직 한국어뿐이다 | 대기실 화면을 여러 언어로 바꿀 때의 후속 |
| 네 언어를 한 글에 이어 붙인다 | 계약을 바꾸지 않는다 | 휴대폰 대기 화면에 네 문단이 서고 화면 낭독기가 언어를 구분하지 못한다 | 쓰지 않는다 |
| 보낼 때마다 템플릿을 읽는다 | 접수 때 글을 저장하지 않는다 | 고친 템플릿이 이미 걸린 공지를 바꾸거나, 검토 중이 된 템플릿이 재시도를 실패시킨다. 같은 판의 재전송이 다른 글을 보낸다 | 결정 2로 접수 때 고정 |
| 요청의 `banner`를 승인 문구와 같을 때만 받는다 | 화면이 글을 미리 보낼 수 있다 | 운영자가 쓴 글이 공지 칸에 서는 길이 생긴다(RV-01이 막은 길) | 쓰지 않는다 |

## 결과와 트레이드오프

- 명령 7이 처음으로 동작한다. 승인한 ko 문구가 대기 화면 공지 칸(`q:{event:E}:notice`의 `banner`)에 서고 되돌리면 지워진다.
- 남는 한계(이번 묶음 밖):
  - 영어·일본어·중국어 이용자도 한국어 공지를 본다. 언어별 공지는 대기실 화면을 여러 언어로 바꿀 때 함께 한다.
  - 로비(셔플 전 대기, ADR-0208 결정 8의 ⑤ 운영 공지)에는 공지가 서지 않는다. 대기 상태 파일은 순번을 받은 뒤에 읽으므로 로비가 받을 출처가 계약에 없다. 새 계약 결정이 필요하다. → 닫음(2026-12-05, [ADR-0437](0437-lobby-and-seat-screen-read-queue-file-segment0-banner.md) 결정 1·3: 로비도 대기 상태 파일 구간 0의 `banner`를 읽는다).
  - 명령 7의 purchase-svc 몫(좌석 선택 화면 위 공지, 설정 사건 `LobbyBannerValue {templateId}`)은 아직 없다. ops-svc는 명령 7을 설정 사건으로 내지 않고 purchase-svc에도 받는 코드가 없다(ADR-0365 결정 13 끝 문장). → 닫음(2026-12-05, ADR-0437 결정 2: purchase-svc 몫을 없애고 좌석 화면도 구간 0의 `banner`를 읽는다).
  - 템플릿의 '마지막 사용'(`lastUsedAt`)은 명령 7이 써도 비어 있다(명령 모듈이 템플릿 모듈에 쓰는 길이 따로 필요하다).

## 되돌릴 조건과 확인

- 확인: ops-svc `test/f035-lobby-banner.test.ts`(T19 ①~⑦, T21 ①②), `test-int/f035-lobby-banner.int.test.ts`(T20, 실제 queue-svc·Valkey), `test/f021-review-repro.test.ts`(RV-01 ①②), 화면 `tools/web-checks/console-commands/notices-actual.spec.mjs`(T17 ②).
- 되돌릴 조건: 대기실 화면이 여러 언어를 그리게 되면 결정 1을 언어별 글로 바꾸는 새 ADR을 쓴다(받는 쪽·계약을 함께 고친다).
