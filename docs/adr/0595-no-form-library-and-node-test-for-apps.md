# ADR-0595: 화면 폼에 폼 라이브러리를 쓰지 않고, 앱 시험은 Node 내장 시험 실행기와 Playwright로 한다

- **상태**: 채택(2026-12-25, 소유자 결정 D25-8 사1). [ADR-0020](0020-forms-rhf-zod-over-formik.md)의 결정 1·2와 [ADR-0018](0018-reject-enzyme.md)의 React Testing Library·Vitest 몫을 대신한다. Enzyme과 Formik + Yup을 쓰지 않는 결정은 그대로다.
- **관련**: [ADR-0245](0245-partner-wizard-local-draft-single-create.md) 결정 6, [ADR-0217](0217-queue-room-three-engine-t0-checks.md), docs/frontend.md §3.1·§5.17, docs/design/d2-design-system.md §3.1, docs/devops.md §3.3
- **관련 ID**: NFR-012, FE-T2, FE-T4, FE-T9, FE-T12, FE-T13, FE-T23, FE-T24, FE-T28

## 맥락

- 정본은 폼에 React Hook Form, 화면 부품 시험에 Vitest와 React Testing Library를 쓴다고 적었다. 그러나 화면을 다 만든 지금도 둘 다 어느 `package.json`에도 없다.
- 폼은 React 상태와 순수한 검사 함수로 만들었다. 공연 등록 화면은 폼 라이브러리를 쓰지 않는다고 이미 정했다(ADR-0245).
- 앱의 시험은 `node --test`로 돈다. 세어 보니 시험 파일이 소비자 웹 270개, 파트너 135개, 관제 159개이고 Vitest를 쓰는 것은 없다. 눌러 보는 확인은 `tools/web-checks`의 Playwright가 한다.

## 결정

1. **폼 라이브러리를 쓰지 않는다.** 입력 값은 React 상태에 두고, 검사는 화면 밖에서도 부를 수 있는 순수 함수로 쓴다. 네 앱이 같다.
2. **검사 규칙의 자리는 그대로다.** 요청의 형·필수·길이는 계약이 정하고 서버가 마지막으로 본다. 계약에 적을 수 없는 규칙 가운데 화면과 서버가 함께 쓰는 것은 `packages/validation`에 Zod로 한 번만 쓴다. 화면의 검사는 사용자에게 빨리 알려 주는 용도다.
3. **앱 시험은 둘로 한다.** 계산과 상태 전이, 부품이 그려 낸 HTML은 `node --test`로 본다. 누르기·포커스·브라우저 기능(IndexedDB, Web Locks 등)은 Playwright로 본다.
4. **앱에는 React Testing Library, jsdom, Vitest를 들이지 않는다.** Vitest 브라우저 모드도 쓰지 않는다. `packages/*`와 `services/*`의 시험 실행기는 그대로다.

## 버린 안

| 안 | 버린 까닭 |
| --- | --- |
| 정본대로 두 도구를 들인다 | 이미 도는 폼과 시험을 다시 써야 하고, 폼 라이브러리만큼 내려받는 파일이 커진다. 얻는 것을 잰 적이 없다 |
| 새 화면에만 들인다 | 같은 일을 하는 방법이 둘이 된다 |

## 결과

- 코드는 바뀌지 않는다. 정본이 코드와 같아진다.
- 글자를 칠 때마다 그 폼을 다시 그린다. 지금 폼은 칸이 적어 문제로 드러난 적이 없지만, 느린 기기에서 재지는 않았다.
- 누르기까지 보는 부품 시험은 브라우저를 띄우므로 느리다. 그래서 규칙은 되도록 순수 함수로 떼어 `node --test`로 본다.

## 되돌릴 조건

입력에 답하는 시간(INP)이 200ms를 넘고 원인이 폼을 다시 그리는 것이면, 그 폼만 비제어 입력(값을 DOM에 두는 방식)으로 바꾼다. 그래도 모자라면 폼 라이브러리를 다시 본다.
