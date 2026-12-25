// 화면 앱의 서버 값 캐시(docs/frontend.md §3.1.1, ADR-0600). TanStack Query를 싣는다. 첫 화면 JS를 아끼는 화면은 './query/late'를 쓴다.
export { apiKey, type ApiKeyOptions, type Audience, type ReadPath } from './api-key';
export { FRESHNESS, clearQueryCache, createQueryClient, pollEvery } from './client';
export { lateSource, type LateSource } from './late-source';
export { isOutcomeUnknown, writeIntent, type WriteIntent } from './write-intent';
