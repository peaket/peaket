// 인증 앱 등록 주소를 읽는 규칙(SCR-020 ④·⑦).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { totpSecretOf, totpSecretText } from './otpauth.ts';

test('F-07-13 T2-① otpauth 주소에서 비밀 키만 뽑아 4자씩 보이고, 주소가 아니거나 secret이 없으면 지어내지 않는다', () => {
  // 20바이트 시드의 base32(32자). URI 인코딩·소문자·padding을 너그럽게 읽는다
  assert.equal(totpSecretOf('otpauth://totp/PEAKET:partner%40example.test?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=PEAKET'), 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP');
  assert.equal(totpSecretOf('otpauth://totp/PEAKET:a?secret=jbswy3dpehpk3pxp'), 'JBSWY3DPEHPK3PXP');
  assert.equal(totpSecretOf('otpauth://totp/PEAKET:a?secret=JBSWY3DP===='), 'JBSWY3DP');
  assert.equal(totpSecretOf('not-a-url'), '');
  assert.equal(totpSecretOf('otpauth://totp/PEAKET:a?issuer=PEAKET'), '');
  assert.equal(totpSecretOf('otpauth://totp/PEAKET:a?secret=not base32!'), '');
  // 4자씩 띄우되 원문 글자는 바꾸지 않는다
  assert.equal(totpSecretText('JBSWY3DPEHPK3PXP'), 'JBSW Y3DP EHPK 3PXP');
  assert.equal(totpSecretText(''), '');
});
