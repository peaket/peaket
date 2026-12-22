// 인증 앱 등록 주소(otpauth://)를 화면이 읽는 규칙. 내 계정의 '인증 앱 다시 등록'과 초대 수락(SCR-020 ④)이 함께 쓴다.
// 비밀 키는 부르는 화면의 메모리에만 둔다. 경로 별칭 없이 두어 node 시험이 바로 읽는다.

/**
 * otpauth 주소에서 비밀 키(base32)만 뽑는다.
 * 주소가 아니거나 secret이 base32 꼴이 아니면 빈 문자열이다(지어내지 않는다).
 */
export function totpSecretOf(otpauthUri: string): string {
  try {
    const secret = new URL(otpauthUri).searchParams.get('secret') ?? '';
    return /^[A-Z2-7]+=*$/i.test(secret) ? secret.replace(/=+$/, '').toUpperCase() : '';
  } catch {
    return '';
  }
}

/** 비밀 키를 인증 앱에 넣기 쉽게 4자씩 띄운다(원문은 바꾸지 않는다) */
export function totpSecretText(secret: string): string {
  const clean = secret.replace(/\s/g, '').toUpperCase();
  return clean.match(/.{1,4}/g)?.join(' ') ?? '';
}
