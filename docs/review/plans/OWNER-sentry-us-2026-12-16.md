# 작업 계획: OWNER-sentry-us-2026-12-16 — Sentry 미국 저장 위치를 개인정보 문서와 처리방침 화면에 반영한다

- **묶음**: `OWNER-sentry-us-2026-12-16`(OPS-070, LCH-180, POL-027). C등급 코드 묶음이고 시험 먼저다(계획 → 시험 → 시험 리뷰 → 구현, ADR-0372).
- **왜**: 소유자가 2026-12-16에 만든 Sentry 조직은 미국 저장 위치이고, 같은 날 "미국으로 두기"로 정했다. 정본과 처리방침 화면은 독일(EU)을 전제로 적혀 있어 사실과 다르다.
- **정본**: ADR-0472, `docs/security/data-classification.md` 국-07·Sentry 행·법률 확인 #28.

## 할 일

1. 계획 커밋(이 커밋): ADR-0472를 쓰고 정본을 고친다. `data-classification.md`, `03-policies-glossary.md`, `threat-model.md`, `observability.md` §11, ADR-0139 상태 줄과 결정 3, `F-01-12-sentry.md`, `BAT-590-legal-review.md`.
2. 시험: `apps/web/src/entities/policy-doc/model.test.mjs`에 처리방침(`privacy`)의 국-07 줄을 보는 시험을 더한다. 나라 `미국(아이오와)`, 받는 자 `Functional Software, Inc.(Sentry)`, 보관 기간 `30일`이 그 줄에 있고, 처리방침 어디에도 `독일`과 `판정 때 정함`이 없다.
3. 구현: `apps/web/src/entities/policy-doc/model.ts`의 `CROSS_BORDER_ROWS` 국-07 줄만 고친다. 칸 차례는 그대로다(번호, 이전 항목, 나라, 받는 자, 목적, 보관 기간).

## 하지 않는 것

- 오류를 모으는 코드와 가림 설정을 바꾸지 않는다.
- `docs/walkthrough/`(해설서)의 'Sentry EU' 세 자리는 고치지 않는다. 해설서는 개발이 끝난 뒤 한 번에 맞춘다(ADR-0252).
- Sentry 서버 DSN의 자리와 메인 폴더의 미커밋 변경은 다루지 않는다.

## 남은 위험

1. 제28조의8 제1항 제3호 가목은 해석이다. 실제 이용자를 받기 전에 법률 검토와 데이터 처리 계약이 필요하다(ADR-0472 결정 4).
2. 유료 등급으로 올리면 보관 기간이 90일이 된다. 화면과 정본을 먼저 고쳐야 한다. 이를 자동으로 잡는 장치는 없다.

## 실패 확인

(시험 담당이 적는다)

## 리뷰

(시험 리뷰 담당이 적는다)

## 시험 결과

(구현 담당이 적는다)

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | owner-sentry-us-plan | claude-opus-5-5 | 2026-12-16T18:43+09:00 | 2026-12-16T18:45+09:00 |
