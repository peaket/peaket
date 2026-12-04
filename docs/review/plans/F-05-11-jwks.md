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

## 확인 명령

```bash
corepack pnpm --filter @peaket/ticket-svc test test/config.test.ts
corepack pnpm exec turbo run typecheck --filter=@peaket/ticket-svc
```

## 리뷰

### 시험 리뷰

### 구현 리뷰
