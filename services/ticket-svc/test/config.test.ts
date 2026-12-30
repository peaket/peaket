// ticket-svc 설정 시험(BUILD_ORDER GAT-170, R-537): staging·prod에서 공유 Redis·identity 주소 없이 시작하지 않는다.
import { describe, expect, test } from 'vitest';
import { loadTicketServiceConfig } from '../src/config.js';

const DB = 'postgres://peaket:peaket@127.0.0.1:5432/peaket';
const JWKS = 'http://identity-svc:3000/.well-known/jwks.json';
const ISSUER = 'https://identity.peaket.example';
/** staging·prod가 요구하는 스캐너 출처 둘(자리 표시 도메인은 받지 않는다) */
const ORIGINS = { PEAKET_PUBLIC_ORIGIN: 'https://scanner-api.peaket.site', PEAKET_SCANNER_PWA_ORIGIN: 'https://scanner.peaket.site' };

describe('ticket-svc 설정 [GAT-170]', () => {
  test('local·ci는 메모리 저장소를 허용하고, staging·prod는 Redis와 identity 주소가 없으면 시작하지 않는다', () => {
    expect(loadTicketServiceConfig({ PEAKET_DATABASE_URL: DB, PEAKET_ENV: 'ci' }).redisUrl).toBeUndefined();
    expect(() => loadTicketServiceConfig({ PEAKET_DATABASE_URL: DB, ...ORIGINS, PEAKET_ENV: 'prod' })).toThrow(/PEAKET_IDENTITY_GRPC_URL/);
    expect(() => loadTicketServiceConfig({ PEAKET_DATABASE_URL: DB, ...ORIGINS, PEAKET_ENV: 'prod', PEAKET_IDENTITY_GRPC_URL: 'identity-svc:50051' })).toThrow(/PEAKET_TICKET_REDIS_URL/);
    expect(() => loadTicketServiceConfig({ PEAKET_DATABASE_URL: DB, ...ORIGINS, PEAKET_ENV: 'prod', PEAKET_IDENTITY_GRPC_URL: 'identity-svc:50051', PEAKET_TICKET_REDIS_URL: 'redis://127.0.0.1:6379' })).toThrow(/PEAKET_TRANSFER_REF_SECRET/);
    expect(loadTicketServiceConfig({ PEAKET_DATABASE_URL: DB, ...ORIGINS, PEAKET_ENV: 'prod', PEAKET_TICKET_REDIS_URL: 'redis://127.0.0.1:6379', PEAKET_IDENTITY_GRPC_URL: 'identity-svc:50051', PEAKET_TRANSFER_REF_SECRET: 'secret', PEAKET_IDENTITY_FAN_JWKS_URL: JWKS, PEAKET_IDENTITY_ISSUER: ISSUER })).toMatchObject({
      identityGrpcUrl: 'identity-svc:50051',
      redisUrl: 'redis://127.0.0.1:6379',
      transferRefSecret: 'secret',
    });
  });

  test('O-T35 ⑥ staging·prod는 기기 증명과 스캐너 웹의 출처가 없거나 자리 표시면 그 이름을 밝히고 시작하지 않는다 [ASVS v5.0.0-3.5.1]', () => {
    const full = { PEAKET_DATABASE_URL: DB, ...ORIGINS, PEAKET_TICKET_REDIS_URL: 'redis://127.0.0.1:6379', PEAKET_IDENTITY_GRPC_URL: 'identity-svc:50051', PEAKET_TRANSFER_REF_SECRET: 'secret', PEAKET_IDENTITY_FAN_JWKS_URL: JWKS, PEAKET_IDENTITY_ISSUER: ISSUER };
    for (const PEAKET_ENV of ['staging', 'prod']) {
      for (const [name, placeholder] of [['PEAKET_PUBLIC_ORIGIN', 'https://scanner-api.peaket.example'], ['PEAKET_SCANNER_PWA_ORIGIN', 'https://scanner.peaket.example']] as const) {
        expect(() => loadTicketServiceConfig({ ...full, PEAKET_ENV, [name]: undefined })).toThrow(name);
        expect(() => loadTicketServiceConfig({ ...full, PEAKET_ENV, [name]: placeholder })).toThrow(name);
      }
      expect(loadTicketServiceConfig({ ...full, PEAKET_ENV }).scannerPwaOrigin).toBe('https://scanner.peaket.site');
    }
  });

  test('O-T58 ⑤ 스캐너 앱 최소 판은 종이 표를 읽는 첫 판이 기본이고, 환경 값으로 올린다. 판 모양이 아니면 시작하지 않는다', () => {
    const minimumOf = (PEAKET_SCANNER_MIN_APP_VERSION?: string) => loadTicketServiceConfig({ PEAKET_DATABASE_URL: DB, PEAKET_ENV: 'ci', PEAKET_SCANNER_MIN_APP_VERSION }).scannerMinAppVersion;
    expect(minimumOf()).toBe('1.5.0');
    expect(minimumOf(' 1.6.2 ')).toBe('1.6.2');
    expect(() => minimumOf('1.6')).toThrow(/PEAKET_SCANNER_MIN_APP_VERSION/);
  });

  test('스캐너 오프라인 허용 시간은 기본 24시간이고 양의 밀리초만 받는다 [GAT-160]', () => {
    expect(loadTicketServiceConfig({ PEAKET_DATABASE_URL: DB, PEAKET_ENV: 'ci' }).scannerMaxOfflineMs).toBe(24 * 60 * 60_000);
    expect(loadTicketServiceConfig({ PEAKET_DATABASE_URL: DB, PEAKET_ENV: 'ci', PEAKET_SCANNER_MAX_OFFLINE_MS: '60000' }).scannerMaxOfflineMs).toBe(60_000);
    expect(() => loadTicketServiceConfig({ PEAKET_DATABASE_URL: DB, PEAKET_ENV: 'ci', PEAKET_SCANNER_MAX_OFFLINE_MS: '0' })).toThrow(/PEAKET_SCANNER_MAX_OFFLINE_MS/);
    expect(() => loadTicketServiceConfig({ PEAKET_DATABASE_URL: DB, PEAKET_ENV: 'ci', PEAKET_SCANNER_MAX_OFFLINE_MS: 'abc' })).toThrow(/PEAKET_SCANNER_MAX_OFFLINE_MS/);
  });
});

describe('ticket-svc 설정 — 운영에서 팬 JWKS 주소 필수 [GAT-055]', () => {
  const PROD_BASE = {
    ...ORIGINS,
    PEAKET_DATABASE_URL: DB,
    PEAKET_IDENTITY_GRPC_URL: 'identity-svc:50051',
    PEAKET_TICKET_REDIS_URL: 'redis://127.0.0.1:6379',
    PEAKET_TRANSFER_REF_SECRET: 'secret',
  };

  test.each(['prod', 'staging'])('GAT-055 ① %s에서 팬 JWKS 주소가 없으면 시작하지 않는다', (envName) => {
    expect(() => loadTicketServiceConfig({ ...PROD_BASE, PEAKET_ENV: envName })).toThrow(/PEAKET_IDENTITY_FAN_JWKS_URL/);
    expect(() => loadTicketServiceConfig({ ...PROD_BASE, PEAKET_ENV: envName, PEAKET_IDENTITY_ISSUER: ISSUER })).toThrow(/PEAKET_IDENTITY_FAN_JWKS_URL/);
  });

  test.each(['', '   '])('GAT-055 ② 운영에서 팬 JWKS 주소가 빈 값(%j)이어도 시작하지 않는다', (blank) => {
    expect(() => loadTicketServiceConfig({ ...PROD_BASE, PEAKET_ENV: 'prod', PEAKET_IDENTITY_FAN_JWKS_URL: blank, PEAKET_IDENTITY_ISSUER: ISSUER })).toThrow(/PEAKET_IDENTITY_FAN_JWKS_URL/);
  });

  test.each([undefined, 'local', 'ci', 'demo'])('GAT-055 ③ PEAKET_ENV=%s는 JWKS 없이도 읽히고 identityFanJwksUrl이 없다', (envName) => {
    const cfg = loadTicketServiceConfig({ PEAKET_DATABASE_URL: DB, ...(envName === undefined ? {} : { PEAKET_ENV: envName }) });
    expect(cfg).not.toHaveProperty('identityFanJwksUrl');
  });

  test('GAT-055 ④ 운영에서 JWKS·ISSUER가 둘 다 있으면 공백을 잘라 싣고, ISSUER가 없거나 공백이면 시작하지 않는다', () => {
    const prod = { ...PROD_BASE, PEAKET_ENV: 'prod' };
    expect(loadTicketServiceConfig({ ...prod, PEAKET_IDENTITY_FAN_JWKS_URL: `  ${JWKS}  `, PEAKET_IDENTITY_ISSUER: `  ${ISSUER}  ` })).toMatchObject({
      identityFanJwksUrl: JWKS,
      identityIssuer: ISSUER,
    });
    expect(() => loadTicketServiceConfig({ ...prod, PEAKET_IDENTITY_FAN_JWKS_URL: JWKS })).toThrow(/PEAKET_IDENTITY_ISSUER/);
    expect(() => loadTicketServiceConfig({ ...prod, PEAKET_IDENTITY_FAN_JWKS_URL: JWKS, PEAKET_IDENTITY_ISSUER: '  ' })).toThrow(/PEAKET_IDENTITY_ISSUER/);
  });
});
