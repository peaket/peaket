// 본인확인기관 호출을 재는 껍데기(관제 '본인확인·사람 확인' 위젯의 원천, ADR-0653). 어느 기관 어댑터를 끼워도 같은 지표가 나온다.
// 이용자가 취소했거나 값이 틀린 것은 기관이 답한 것이라 오류로 세지 않는다.
import { measureDependency } from '@peaket/platform';
import type { VerificationProvider } from '../domain/ports.js';
import { ProviderUnavailable } from '../domain/verification.js';

export function measuredVerificationProvider(provider: VerificationProvider): VerificationProvider {
  return {
    window: (attemptId) => provider.window(attemptId),
    confirm: (attemptId, result) => measureDependency('identity-provider', () => provider.confirm(attemptId, result), (err) => err instanceof ProviderUnavailable),
  };
}
