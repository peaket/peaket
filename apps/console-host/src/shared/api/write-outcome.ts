// 쓰기의 답을 듣지 못했을 때의 안내(docs/frontend.md §3.1.1 '쓰기'). 서버가 이미 처리했을 수 있어 '하지 못했다'고 적지 않는다.
export { isOutcomeUnknown } from '@peaket/api-client/query';

export const OUTCOME_UNKNOWN_TEXT = '서버의 답을 받지 못해 처리되었는지 알 수 없습니다. 지금 상태를 다시 읽으니 확인한 뒤 다시 시도해 주세요.';
