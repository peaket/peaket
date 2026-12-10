// SCR-064 권한 변경 재인증(act PERMISSION_CHANGE, 비밀번호·TOTP·패스키).
// 정본: docs/api/openapi.yaml POST /v1/ops/auth/reauthentications(OpsReauthPasswordStep act), authz-matrix §6,
// docs/features/identity.md §6. features/admin-reauth은 APPROVAL·OPS_COMMAND·AUTHORITY_DATA만 받아 이 화면의 권한 변경 묶음을
// 요청하지 못한다. 두 단계 몸통은 같은 계약이라 그쪽의 패스키 변환 함수를 그대로 쓴다.
import { createOpsAuthReauthentication } from '@peaket/api-client/endpoints/ops';
import { hasPasskeyFactor, serializeAssertion, toRequestOptions } from '@/features/admin-reauth/api';
import { ensureConsoleApi } from '@/shared/api';

export async function requestPermissionReauth(input: { password: string; code: string }): Promise<string> {
  if (!ensureConsoleApi()) throw new Error('관제 API 주소가 설정되지 않았습니다');
  const first = (
    await createOpsAuthReauthentication({
      act: 'PERMISSION_CHANGE',
      password: input.password,
      code: input.code.trim(),
      withPasskey: true,
    })
  ).data;
  if (first.next === 'DONE') {
    if (!hasPasskeyFactor(first.factors)) throw new Error('패스키 확인 없이 발급된 재인증 토큰은 쓸 수 없습니다');
    return first.reauthToken;
  }
  if (typeof navigator === 'undefined' || !navigator.credentials?.get) throw new Error('이 브라우저에서는 패스키를 쓸 수 없습니다');
  const credential = await navigator.credentials.get({ publicKey: toRequestOptions(first.publicKey) });
  if (!credential) throw new Error('패스키 확인을 마치지 못했습니다');
  const second = (
    await createOpsAuthReauthentication({
      reauthStep: first.reauthStep,
      credential: serializeAssertion(credential),
    })
  ).data;
  if (second.next !== 'DONE' || !hasPasskeyFactor(second.factors)) throw new Error('패스키 확인 없이 발급된 재인증 토큰은 쓸 수 없습니다');
  return second.reauthToken;
}
