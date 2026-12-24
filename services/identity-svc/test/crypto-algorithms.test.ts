// identity-svc가 쓰는 암호 함수와 알고리즘을 원본 전체에서 모아 허용 목록과 견준다(docs/security/asvs/auth.md V11).
// 새 알고리즘을 들이면 여기서 실패한다. 근거를 추적 표와 ADR에 적고 목록을 고친다.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

const SRC = new URL('../src/', import.meta.url);
const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((f) => f.endsWith('.ts'))
  .map((f) => ({ path: f.replaceAll('\\', '/'), text: readFileSync(new URL(f.replaceAll('\\', '/'), SRC), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1') }));
/** 원본에서 식을 찾아 '값 → 쓰는 파일' */
const uses = (re: RegExp) => {
  const out = new Map<string, string[]>();
  for (const f of files) for (const m of f.text.matchAll(re)) out.set(m[1]!, [...new Set([...(out.get(m[1]!) ?? []), f.path])].sort());
  return out;
};

describe('identity-svc의 암호 알고리즘', () => {
  test('[ASVS v5.0.0-11.2.1] 암호는 Node 내장 crypto·KMS·jose로만 한다', () => {
    const libraries = uses(/from '([^'.][^']*)'/g);
    const crypto = [...libraries.keys()].filter((n) => /crypto|jose|kms|bcrypt|argon|scrypt|noble|elliptic|forge|sodium|jsonwebtoken/i.test(n)).sort();
    expect(crypto).toEqual(['@aws-sdk/client-kms', 'jose', 'node:crypto']);
  });

  test('[ASVS v5.0.0-11.2.3] [ASVS v5.0.0-11.4.1] [ASVS v5.0.0-11.4.3] 해시·MAC은 SHA-256이고, SHA-1은 유출 비밀번호 조회의 앞 글자와 TOTP(RFC 6238)에만, SHA-512는 시험 본인확인 기관에만 있다', () => {
    const hashes = uses(/create(?:Hash|Hmac)\(\s*'([^']+)'/g);
    expect([...hashes.keys()].sort()).toEqual(['sha1', 'sha256', 'sha512']);
    expect(hashes.get('sha1')).toEqual(['modules/admin/adapters/hibp-breach-list.ts', 'modules/admin/domain/totp.ts']);
    expect(hashes.get('sha512')).toEqual(['modules/verification/adapters/test-verification-provider.ts']);
    // 이름을 변수로 넘기는 호출이 없다(위 셈에서 빠지지 않는다)
    expect([...uses(/(create(?:Hash|Hmac)\(\s*[^'\s])/g).keys()]).toEqual([]);
  });

  test('[ASVS v5.0.0-11.3.1] [ASVS v5.0.0-11.3.2] [ASVS v5.0.0-11.3.3] 암호화는 인증 암호화인 AES-256-GCM뿐이고 ECB·CBC와 RSA 암호화가 없다', () => {
    expect([...uses(/create(?:Cipher|Decipher)iv\(\s*'([^']+)'/g).keys()]).toEqual(['aes-256-gcm']);
    expect([...uses(/\b(publicEncrypt|privateDecrypt|createCipher|createDecipher)\(/g).keys()]).toEqual([]);
  });

  test('[ASVS v5.0.0-11.6.1] 토큰 서명은 ES256이고 RS256은 패스키 등록의 허용 알고리즘 말고는 없다', () => {
    expect([...uses(/setProtectedHeader\(\{ alg: '([^']+)'/g).keys()]).toEqual(['ES256']);
    expect([...uses(/\b(HS256|HS384|HS512|RS384|RS512|none)'/g).keys()].filter((a) => a !== 'none')).toEqual([]);
  });

  test('[ASVS v5.0.0-6.4.2] 관리 계정 표와 계약에 비밀번호 힌트·비밀 질문 칸이 없다', () => {
    const schema = files.find((f) => f.path === 'modules/admin/adapters/db/schema.ts')!.text;
    expect(schema).toMatch(/password_phc/);
    expect(schema).not.toMatch(/hint|question|answer/i);
    const auth = readFileSync(new URL('../../../docs/api/openapi.yaml', import.meta.url), 'utf8')
      .split('\n')
      .filter((l) => /password/i.test(l))
      .join('\n');
    expect(auth).not.toMatch(/passwordHint|securityQuestion|secretAnswer|password_hint/i);
  });
});
