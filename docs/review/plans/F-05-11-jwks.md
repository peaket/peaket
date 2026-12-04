# 묶음 계획: F-05-11-jwks (GAT-055 T1 — 운영에서 팬 JWKS 주소 필수화)

- **등급·차례**: A(기능 행 F-05-11, ADR-0381). 계획 → 시험 → 시험 리뷰 → 고정 → 구현 → 구현 리뷰. 시험 담당과 구현 담당은 다른 세션이고 구현 담당은 시험 파일을 고치지 않는다.
- **근거**: `docs/review/plans/BAT-410.md` RV-05(140행)·204행, `docs/BUILD_ORDER.md` GAT-055 꼬리 '목표 안 남은 것(ADR-0418)' T1.

## 1. 목적·범위

운영(staging·prod, `PEAKET_ENV`가 없음·local·ci·demo가 아닌 값)에서 `PEAKET_IDENTITY_FAN_JWKS_URL`이 없거나 공백이면 ticket-svc 설정 읽기(`loadTicketServiceConfig`)가 던져 시작하지 않게 한다. 지금은 시작은 되고 모든 양도·돌려주기가 403으로 닫히는데(`start.ts` 165행의 닫힌 대역), 이것을 시작 실패로 앞당겨 배포 때 바로 드러나게 한다. purchase-svc는 이미 같은 규칙이다(`services/purchase-svc/src/refund-wiring.ts` `fanReauthGateFromEnv`).

- **발급자(ISSUER) 결정**: 이미 있는 'JWKS 있고 ISSUER 없음 → 운영 시작 실패' 규칙을 그대로 둔다. JWKS가 운영 필수가 되므로 ISSUER도 사실상 필수가 되고, 새 문구는 만들지 않는다. 검사 차례는 JWKS 먼저, ISSUER 다음이다.
- **주소 꼴 검사**(https만 등)는 하지 않는다. purchase-svc도 존재·공백만 본다.
- 오류 문구는 기존 꼴: `PEAKET_IDENTITY_FAN_JWKS_URL이 없다(…까닭)`.
- **영향 확인**: `deploy/envs/staging`·`prod`에는 ticket-svc 값 파일이 아직 없어 깨질 배포가 없다. `deploy/envs/local/demo/ticket-svc.yaml`은 demo(시험 환경)라 영향이 없다(감독 확인).
- 범위 밖: `start.ts`의 닫힌 대역(local·ci·demo용, 그대로), ops-svc·core-svc·payment·`docs/api/proto/`·apps/partner·identity.

## 2. 수용 기준

시험 ID는 기존 `config.test.ts`가 단계 ID를 쓰는 꼴(`[GAT-170]`·`[GAT-160]`)을 따라 `GAT-055 ①~④`로 한다(I-T54 ⑤ 등은 장부에서 다른 화면 몫이라 겹치지 않게 단계 ID를 쓴다).

| ID | 기준 |
| --- | --- |
| GAT-055 ① | PEAKET_ENV=prod(또 staging)에서 JWKS 주소가 없으면 `/PEAKET_IDENTITY_FAN_JWKS_URL/`로 던진다 |
| GAT-055 ② | 같은 환경에서 빈 문자열·공백만이어도 던진다 |
| GAT-055 ③ | PEAKET_ENV 없음·local·ci·demo는 JWKS 없이도 읽히고 `identityFanJwksUrl`이 없다(닫힌 대역 그대로) |
| GAT-055 ④ | 운영에서 JWKS와 ISSUER가 둘 다 있으면 앞뒤 공백을 자른 값이 실리고, JWKS만 있고 ISSUER가 없거나 공백이면 `PEAKET_IDENTITY_ISSUER`로 던진다(기존 규칙 유지) |

## 3. 손댈 파일

- `services/ticket-svc/src/config.ts` — `!test && !hasJwks` 검사 한 줄과 `identityFanJwksUrl` 주석(운영 필수) 갱신.
- `services/ticket-svc/test/config.test.ts` — 위 ①~④ 시험 추가. 기존 시험 중 운영 환경으로 성공을 기대하는 것(`PEAKET_ENV: 'prod'`로 `toMatchObject`)은 JWKS·ISSUER를 함께 넣도록 고쳐야 한다(시험 담당 몫).

## 4. 실패 시나리오

- 운영 배포에 값이 빠지면 파드가 뜨지 않는다(CrashLoop). 의도한 동작이다.
- 운영 값 파일이 아직 없으니 나중에 만들 때 JWKS·ISSUER 둘을 함께 넣어야 한다.
- 시험 환경 판정(`isTestEnv`)은 바꾸지 않는다. PEAKET_ENV 오타는 운영으로 보고 시작을 막는다(기존과 같다).

## 실패 확인

구현 전 트리에서 `test/config.test.ts` 11개 중 4개 실패·7개 통과(기존 2 + ③ 4 + ④ 1).

- 실패 4: GAT-055 ① prod·staging(JWKS 없는데 던지지 않고 읽힘), GAT-055 ② 빈 값·공백(같은 까닭). 지금 판은 `hasJwks`가 거짓이면 아무 검사도 없다.
- 통과 3묶음: GAT-055 ③(local·ci·demo·없음은 닫힌 대역 보호)과 ④(JWKS만 있고 ISSUER 없음 → 던짐은 기존 규칙, 둘 다 있으면 공백 자름)는 현행을 지키는 보호 시험이다.
- 기존 GAT-170 시험의 운영 성공 기대는 JWKS·ISSUER를 함께 넣도록 고쳤다. 같은 패키지의 다른 시험·통합 시험은 `loadTicketServiceConfig`를 운영 환경으로 부르지 않아 고칠 것이 없다(`tenant-rate-limit-wiring.test.ts`의 prod는 `createService` 경로).

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | claude-wave3-ticket-F-05-11-jwks-plan | claude-sonnet-5-5 | 2026-12-05T08:16+09:00 | 2026-12-05T08:16+09:00 |
| test | claude-wave3-ticket-F-05-11-jwks-test | claude-sonnet-5-5 | 2026-12-05T08:17+09:00 | 2026-12-05T08:17+09:00 |
| review | claude-wave3-ticket-F-05-11-jwks-test-review | claude-sonnet-5-5 | 2026-12-05T08:17+09:00 | 2026-12-05T08:18+09:00 |
| impl | claude-wave3-ticket-F-05-11-jwks-impl | claude-sonnet-5-5 | 2026-12-05T08:18+09:00 | 2026-12-05T08:22+09:00 |
| review | claude-wave3-ticket-F-05-11-jwks-impl-review | claude-sonnet-5-5 | 2026-12-05T08:22+09:00 | 2026-12-05T08:22+09:00 |

## 시험 결과

구현 뒤 ticket-svc 단위 전체 70파일·605시험 통과(config.test.ts 11개 포함), typecheck·eslint 통과. 첫 실행에서 부하로 무관한 6개가 흔들렸으나 재실행은 전부 통과.

## 확인 명령

```bash
corepack pnpm --filter @peaket/ticket-svc test test/config.test.ts
corepack pnpm exec turbo run typecheck --filter=@peaket/ticket-svc
```

## 리뷰

### 시험 리뷰

판정: **통과, 시험 고정**. 지금 판에서 `test/config.test.ts`를 직접 돌려 11개 중 4 실패(①②: prod·staging JWKS 없음, 빈 값·공백)·7 통과를 확인했다. 실패 까닭은 '던져야 하는데 읽힘'이라 올바른 이유다. 시험 환경 판정(없음·local·ci·demo)은 `config.ts` `isTestEnv`와 같다. 운영 시험은 PROD_BASE에 다른 필수 값을 모두 채워 JWKS 때문에만 던지는지 가른다. ①의 둘째 줄(ISSUER만 있고 JWKS 없음)은 기존 ISSUER 문구에도 `PEAKET_IDENTITY_FAN_JWKS_URL`이 들어 있어서 생기는 우연 통과를 막는다. 공백 자르기는 ④에서 앞뒤 공백 값으로 확인하고, PEAKET_ENV 없음을 운영으로 오인하면 ③이 잡는다. 안티패턴 스킬 파일은 이 작업 폴더에 없어 읽지 못했고, 모킹·고정 대기·빈 단언은 없음을 직접 확인했다.

| ID | 심각도 | 위치 | 내용·제안 |
| --- | --- | --- | --- |
| TR-01 | 낮음(고정 막지 않음) | ① 첫 줄 | JWKS·ISSUER 둘 다 없을 때 던지는 문구가 `/PEAKET_IDENTITY_FAN_JWKS_URL/`이라 기존 ISSUER 문구('…FAN_JWKS_URL은 있는데…')와 구별되지 않는다. 계획의 '검사 차례는 JWKS 먼저'는 `/없다/`나 `^PEAKET_IDENTITY_FAN_JWKS_URL이 없다/`로 못 박으면 확정된다. 구현이 틀려도 둘째 줄이 막으므로 기록만 한다. |
| TR-02 | 낮음 | ③ | 닫힌 대역 보호는 `identityFanJwksUrl` 부재만 본다. `identityIssuer`도 없어야 하는지는 보지 않는다(ISSUER만 있을 때 local이 싣는 값). 범위 밖이라 기록만 한다. |
| TR-03 | 정보 | 전체 | PEAKET_ENV 오타(`production`·`PROD`)를 운영으로 본다는 계획 4절 내용은 시험이 없다. `isTestEnv`를 안 바꾸므로 이번 묶음 범위 밖이다. |

### 구현 리뷰

판정: **합쳐도 됨**. 구현 커밋 e45a1804e는 config.ts 두 줄(주석 포함)뿐이고, `test/config.test.ts`를 직접 돌려 11개 모두 통과를 확인했다.

- 수용 기준: ①② 운영(prod·staging)에서 JWKS가 없거나 공백이면 `!test && !hasJwks`로 던진다(hasJwks가 trim을 본다). ③ 시험 환경 판정은 기존 `isTestEnv`(없음·local·ci·demo) 그대로고 JWKS 없이 읽히며 반환에 주소가 빠진다. ④ 반환값은 `identityFanJwksUrl.trim()`·`identityIssuer.trim()`이라 공백 자른 값이 실리고, JWKS만 있고 ISSUER가 없으면 기존 문구로 던진다.
- 검사 차례: JWKS 검사가 ISSUER 검사보다 앞이다(둘 다 없으면 JWKS 문구가 먼저). 시험 리뷰 TR-01의 우려는 구현이 맞아 해소됐다.
- 시작 경로: `start.ts` 123행이 `loadTicketServiceConfig(env)`를 부르고 160~170행이 `config.identityFanJwksUrl`로 `JwksFanReauthGate`를 만든다. 주석대로 빈 대역은 시험 환경에서만 생긴다. purchase-svc는 `fanReauthGateFromEnv`가 같은 뜻으로 던지는 구조라 방향이 같다.
- 다른 호출자·배포 값: 호출자는 start.ts와 `scanner-origin.test.ts`(ci 환경)뿐이라 영향이 없다. `deploy/envs/local/demo/ticket-svc.yaml`은 PEAKET_ENV가 local이라 시험 환경이고 깨지지 않는다. staging·prod 값 파일은 아직 없어 영향이 없다.
- 오류 문구: 환경 변수 이름과 설명만 실리고 값은 실리지 않는다.

| ID | 심각도 | 위치 | 내용·제안 |
| --- | --- | --- | --- |
| IR-01 | 정보(막지 않음) | 계획 담당 표·시험 결과 | 범위 밖. staging·prod 값 파일이 생기는 묶음에서 PEAKET_IDENTITY_FAN_JWKS_URL·PEAKET_IDENTITY_ISSUER 둘 다 넣도록 이어서 확인할 것. 시험 리뷰 TR-02·03도 그대로 범위 밖이다. |
