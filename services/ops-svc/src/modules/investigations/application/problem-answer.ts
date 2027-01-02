// 조사 도메인의 거절을 응답 오류로 바꾼다. 그 밖의 오류(이미 바꾼 ProblemError, 예상하지 못한 오류)는 그대로 둔다.
import { ProblemError } from '@peaket/platform';
import { InvestigationProblem } from '../domain/investigation.js';

export const toProblemError = (e: unknown): unknown => (e instanceof InvestigationProblem ? ProblemError.from(e) : e);
