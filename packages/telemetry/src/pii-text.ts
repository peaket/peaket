// 브라우저판 글 속 개인정보 꼴 가림(오류 사건용, F-01-12-sentry, OPS-070, docs/observability.md §7·§11, V-T39 ②).
// 꼴의 원천은 한 곳 `packages/platform/src/pii-patterns.json`이다. 서버 `maskPiiText`와 브라우저가 같은 원천을 읽고,
// 시험 `F0112S ①`이 두 규칙·같은 입력의 결과를 대조한다(정본 값을 베끼지 않는다).
export { PII_TEXT_PASSES, PII_TEXT_PATTERNS, maskPiiText, type PiiTextPattern } from '@peaket/platform/pii-text';
