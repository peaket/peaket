// 취소 ID를 정해진 글에서 만든다. 같은 글이면 늘 같은 값이라, 다시 불러도 결제사 멱등키(cancel-{취소 ID})가 같아 두 번 환급하지 않는다.
import { hashUuid } from './hash-uuid.js';

export const fixedCancellationId = (name: string): string => hashUuid(name);
