// admin-totp 전용 KMS 키와 TOTP 시드 봉투 암호화(F-09-9-kms, docs/features/identity.md §6 '시드 봉투 암호화', ADR-0195·ADR-0428 보강).
// 실제 AWS를 부르지 않는다. 가짜 KMSClient로 명령·암호화 컨텍스트·평문 데이터 키 지우기·환경 값 분리를 본다.
import { readFileSync } from 'node:fs';
import { DecryptCommand, GenerateDataKeyCommand, type KMSClient } from '@aws-sdk/client-kms';
import { describe, expect, test } from 'vitest';
import { KmsTotpSeedCipher, TOTP_KMS_KEY_ENV, totpSeedCipherFromEnv } from '../src/modules/admin/adapters/kms-totp-seed-cipher.js';
import { LocalTotpSeedCipher } from '../src/modules/admin/adapters/local-totp-seed-cipher.js';
import { TotpKeyUnavailable, TotpSeedUnreadable } from '../src/modules/admin/domain/ports.js';

const ACCOUNT = '0190f3a1-7c2e-7a00-8000-000000000d01';
const OTHER = '0190f3a1-7c2e-7a00-8000-000000000d02';
const SEOUL_KEY = 'arn:aws:kms:ap-northeast-2:111122223333:key/mrk-11111111111111111111111111111111';
const PAYMENT_KEY = 'arn:aws:kms:ap-northeast-2:111122223333:key/mrk-22222222222222222222222222222222';
const SEED = Buffer.from('peaket-admin-totp-seed', 'utf8');

/** docs/features/identity.md §6 '시드 봉투 암호화'의 purpose(정본에서 읽는다, 코드 상수를 기대값으로 쓰지 않는다) */
function canonTotpPurpose(): string {
  const line = readFileSync(new URL('../../../docs/features/identity.md', import.meta.url), 'utf8')
    .split('\n')
    .find((l) => l.includes('`totp_seed_enc`') && l.includes('GenerateDataKey'));
  const m = line ? /\{purpose: "([a-z0-9-]+)", accountId\}/.exec(line) : null;
  if (!m) throw new Error("identity.md §6 '시드 봉투 암호화' 줄에서 {purpose: \"…\", accountId}를 읽지 못했다");
  return m[1]!;
}

interface KmsCommand {
  constructor: { name: string };
  input: {
    KeyId?: string;
    KeySpec?: string;
    EncryptionContext?: Record<string, string>;
    CiphertextBlob?: Uint8Array;
  };
}

interface KmsReply {
  Plaintext?: Uint8Array;
  CiphertextBlob?: Uint8Array;
}

/** GenerateDataKey·Decrypt에 같은 데이터 키를 주는 가짜 KMS. 평문 배열의 참조를 돌려줘 0으로 지워졌는지 본다 */
function dataKeyKms() {
  const plaintext = new Uint8Array(32).fill(7);
  const decryptPlaintext = new Uint8Array(32).fill(7);
  const wrapped = new Uint8Array(40).fill(3);
  const seen: KmsCommand[] = [];
  const client = {
    send: async (cmd: KmsCommand): Promise<KmsReply> => {
      seen.push(cmd);
      if (cmd.constructor.name === 'GenerateDataKeyCommand') return { Plaintext: plaintext, CiphertextBlob: wrapped };
      if (cmd.constructor.name === 'DecryptCommand') return { Plaintext: decryptPlaintext };
      throw new Error(`뜻밖의 KMS 명령: ${cmd.constructor.name}`);
    },
  } as unknown as KMSClient;
  return { client, seen, plaintext, decryptPlaintext, wrapped };
}

describe('admin-totp 봉투 암호화의 KMS 계약', () => {
  test('F-09-9 KMS ⑥ admin-totp 봉투는 GenerateDataKey(AES_256)·Decrypt에 {accountId, purpose}를 싣고 평문 데이터 키를 0으로 지운다', async () => {
    const purpose = canonTotpPurpose();
    const kms = dataKeyKms();
    const cipher = new KmsTotpSeedCipher(kms.client, SEOUL_KEY);

    const sealed = await cipher.encrypt(ACCOUNT, SEED);
    expect(kms.seen).toHaveLength(1);
    const generate = kms.seen[0]!;
    expect(generate).toBeInstanceOf(GenerateDataKeyCommand);
    expect(generate.input.KeyId).toBe(SEOUL_KEY);
    expect(generate.input.KeySpec).toBe('AES_256');
    expect(generate.input.EncryptionContext).toEqual({ accountId: ACCOUNT, purpose });
    expect(Object.keys(generate.input.EncryptionContext ?? {})).toHaveLength(2);
    // 저장 꼴: 판 1바이트(1) ‖ 감싼 데이터 키 길이 2바이트(40) ‖ 감싼 데이터 키 ‖ IV 12바이트 ‖ 태그 16바이트 ‖ 암호문
    expect(sealed.readUInt8(0)).toBe(1);
    expect(sealed.readUInt16BE(1)).toBe(40);
    expect(sealed).toHaveLength(3 + 40 + 12 + 16 + SEED.length);
    expect(sealed.subarray(3, 3 + 40)).toEqual(Buffer.from(kms.wrapped));
    expect(kms.plaintext.every((b) => b === 0)).toBe(true);

    expect(await cipher.decrypt(ACCOUNT, sealed)).toEqual(SEED);
    expect(kms.seen).toHaveLength(2);
    const decrypt = kms.seen[1]!;
    expect(decrypt).toBeInstanceOf(DecryptCommand);
    expect(decrypt.input.KeyId).toBe(SEOUL_KEY);
    expect(decrypt.input.EncryptionContext).toEqual({ accountId: ACCOUNT, purpose });
    expect(Buffer.from(decrypt.input.CiphertextBlob ?? [])).toEqual(Buffer.from(kms.wrapped));
    expect(kms.decryptPlaintext.every((b) => b === 0)).toBe(true);
  });

  test('F-09-9 KMS ⑦ [ASVS v5.0.0-11.3.2] [ASVS v5.0.0-11.3.3] admin-totp 봉투는 다른 계정 ID로 열면 가짜 KMS가 같은 데이터 키를 줘도 GCM이 거절한다', async () => {
    const kms = dataKeyKms();
    const cipher = new KmsTotpSeedCipher(kms.client, SEOUL_KEY);
    const sealed = await cipher.encrypt(ACCOUNT, SEED);

    // 가짜 KMS는 EncryptionContext를 무시하고 같은 데이터 키를 준다. 계정이 다르면 추가 인증 데이터가 달라 GCM 태그가 막는다
    await expect(cipher.decrypt(OTHER, sealed)).rejects.toBeInstanceOf(TotpSeedUnreadable);
    const decrypt = kms.seen.at(-1)!;
    expect(decrypt).toBeInstanceOf(DecryptCommand);
    expect(decrypt.input.EncryptionContext).toEqual({ accountId: OTHER, purpose: canonTotpPurpose() });
  });

  test('F-09-9 KMS ⑧ totpSeedCipherFromEnv는 결제 가상계좌 키 설정이 함께 있어도 PEAKET_ADMIN_TOTP_KMS_KEY의 키만 쓰고 별칭을 거절한다', async () => {
    expect(TOTP_KMS_KEY_ENV).toBe('PEAKET_ADMIN_TOTP_KMS_KEY');
    const kms = dataKeyKms();
    const calls: Array<[string | undefined, string]> = [];
    const factory = (endpoint: string | undefined, region: string): KMSClient => {
      calls.push([endpoint, region]);
      return kms.client;
    };
    const cipher = totpSeedCipherFromEnv(
      {
        PEAKET_ENV: 'prod',
        PEAKET_ADMIN_TOTP_KMS_KEY: SEOUL_KEY,
        PEAKET_PAYMENT_VA_FIELD_KMS_KEY: PAYMENT_KEY,
        AWS_REGION: 'ap-northeast-2',
        PEAKET_KMS_FAILOVER_REGION: 'ap-northeast-1',
      },
      factory,
    );
    expect(cipher).toBeInstanceOf(KmsTotpSeedCipher);
    await cipher!.encrypt(ACCOUNT, SEED);
    expect(kms.seen[0]!.input.KeyId).toBe(SEOUL_KEY);
    expect(kms.seen[0]!.input.KeyId).not.toBe(PAYMENT_KEY);
    expect(kms.seen[0]!.input.KeySpec).toBe('AES_256');
    // 서울·도쿄 factory를 각각 만들되, 결제 키 환경 값은 읽지 않는다
    expect(calls).toEqual([
      [undefined, 'ap-northeast-2'],
      [undefined, 'ap-northeast-1'],
    ]);

    expect(() => new KmsTotpSeedCipher(kms.client, 'alias/peaket-admin-totp')).toThrow(/별칭/);
    expect(() => new KmsTotpSeedCipher(kms.client, 'arn:aws:kms:ap-northeast-2:111122223333:alias/peaket-admin-totp')).toThrow(/별칭/);

    const localKey = Buffer.alloc(32, 9).toString('base64');
    expect(totpSeedCipherFromEnv({ PEAKET_ENV: 'local', PEAKET_ADMIN_TOTP_KEY: localKey }, factory)).toBeInstanceOf(LocalTotpSeedCipher);
    expect(totpSeedCipherFromEnv({ PEAKET_ENV: 'ci', PEAKET_ADMIN_TOTP_KEY: localKey }, factory)).toBeInstanceOf(LocalTotpSeedCipher);
    expect(totpSeedCipherFromEnv({}, factory)).toBeNull();
    // 결제 키 환경 값만으로는 TOTP 암호기를 만들지 않는다(fallback 금지)
    expect(
      totpSeedCipherFromEnv({ PEAKET_ENV: 'prod', PEAKET_PAYMENT_VA_FIELD_KMS_KEY: PAYMENT_KEY, PEAKET_KMS_FAILOVER_REGION: 'ap-northeast-1' }, factory),
    ).toBeNull();
    expect(() => totpSeedCipherFromEnv({ PEAKET_ENV: 'prod', PEAKET_ADMIN_TOTP_KEY: localKey }, factory)).toThrow(/PEAKET_ADMIN_TOTP_KEY/);
  });

  test('F-09-9 KMS ⑨ admin-totp 암호기·오류·toJSON에 키·데이터 키·시드가 없다', async () => {
    const kms = dataKeyKms();
    const cipher = new KmsTotpSeedCipher(kms.client, SEOUL_KEY);
    expect(cipher.toJSON()).toBe('[KmsTotpSeedCipher]');
    expect(JSON.stringify(cipher)).toBe('"[KmsTotpSeedCipher]"');

    const keyAndSecrets = `${SEOUL_KEY} ${Buffer.from(kms.plaintext).toString('base64')} ${SEED.toString('base64')}`;
    const failing = {
      send: async (): Promise<KmsReply> => {
        throw Object.assign(new Error(keyAndSecrets), { name: 'AccessDeniedException' });
      },
    } as unknown as KMSClient;
    const broken = new KmsTotpSeedCipher(failing, SEOUL_KEY);
    const unavailable = await broken.encrypt(ACCOUNT, SEED).catch((e: unknown) => e);
    expect(unavailable).toBeInstanceOf(TotpKeyUnavailable);
    expect((unavailable as Error).name).toBe('TotpKeyUnavailable');
    const unavailableShown = JSON.stringify({ name: (unavailable as Error).name, message: (unavailable as Error).message, cause: (unavailable as Error).cause });
    expect(String(unavailable)).not.toContain(SEOUL_KEY);
    expect(unavailableShown).not.toContain(SEOUL_KEY);
    expect(unavailableShown).not.toContain(Buffer.from(kms.plaintext).toString('base64'));
    expect(unavailableShown).not.toContain(SEED.toString('base64'));

    const unreadable = await cipher.decrypt(ACCOUNT, Buffer.alloc(10)).catch((e: unknown) => e);
    expect(unreadable).toBeInstanceOf(TotpSeedUnreadable);
    expect((unreadable as Error).name).toBe('TotpSeedUnreadable');
    expect(String(unreadable)).not.toContain(SEOUL_KEY);
    expect(String(unreadable)).not.toContain(SEED.toString('base64'));
  });
});
