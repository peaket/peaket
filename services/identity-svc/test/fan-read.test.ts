// F-06-5 identity 팬 읽기의 가림·열람 칸 검사와 이름·전화·이메일 찾기(SCR-066, ADR-0657). 실제 개인정보가 아닌 가짜 값만 쓴다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { identityV1Identity } from '@peaket/contracts/proto';
import type { Database } from '@peaket/platform';
import { DrizzleQueryError, type SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { DrizzleFanAccounts, type FanSearchTerm, MemoryFanAccounts, fanAccountHandlers, maskEmail, maskName, maskPhone, searchTermOf, unmaskFieldsOf } from '../src/modules/fan-read/index.js';
import { FAN_SEEDS, describeFanSearchContract } from './fan-search-contract.js';

describe('F-06-5 identity 팬 읽기', () => {
  test('이름·전화·이메일 가림은 ops-svc fan-lookup과 같은 규칙이다', () => {
    expect(maskName('김테스트')).toBe('김**트');
    expect(maskName('가')).toBe('*');
    expect(maskName('가온')).toBe('가*');
    expect(maskName(null)).toBeNull();
    expect(maskPhone('+82 10-0000-5678')).toBe('****5678');
    expect(maskPhone('12')).toBe('****');
    expect(maskEmail('fan-looking@example.test')).toBe('f***@example.test');
    expect(maskEmail(null)).toBeNull();
  });

  test('열람 칸은 NAME·PHONE·EMAIL만, 중복·빈 값·모르는 값은 거절한다', () => {
    expect(unmaskFieldsOf(['NAME', 'PHONE'])).toEqual(['NAME', 'PHONE']);
    expect(unmaskFieldsOf(['EMAIL'])).toEqual(['EMAIL']);
    expect(unmaskFieldsOf([])).toBeUndefined();
    expect(unmaskFieldsOf(['NAME', 'NAME'])).toBeUndefined();
    expect(unmaskFieldsOf(['NAME', 'ADDRESS'])).toBeUndefined();
    expect(unmaskFieldsOf(['NAME', 'PHONE', 'EMAIL', 'NAME'])).toBeUndefined();
  });
});

describeFanSearchContract('메모리', () => new MemoryFanAccounts(FAN_SEEDS));

describe('SCR-066 팬 찾기 값의 검사', () => {
  test('SCR-066 ② 이름은 빈칸을 떼고 NFC로, 전화는 숫자만, 이메일은 소문자로 맞춘다', () => {
    expect(searchTermOf({ name: ` ${'김테스트'.normalize('NFD')} `, phone: '', email: '' })).toEqual({ by: 'name', value: '김테스트' });
    expect(searchTermOf({ name: '', phone: '010-0000-1111', email: '' })).toEqual({ by: 'phone', value: '01000001111' });
    expect(searchTermOf({ name: '', phone: '', email: ' First@Example.test ' })).toEqual({ by: 'email', value: 'first@example.test' });
  });

  test('SCR-066 ② 값이 없거나 둘 이상이거나 길이가 맞지 않으면 받지 않는다', () => {
    for (const bad of [{}, { name: '김테스트', phone: '01000001111' }, { name: '김' }, { name: '가'.repeat(61) }, { phone: '01000001' }, { phone: '010000011112' }, { email: 'a@' }]) {
      expect(searchTermOf({ name: '', phone: '', email: '', ...bad }), JSON.stringify(bad)).toBeUndefined();
    }
  });
});

type Req = Record<string, unknown>;
type Unary = (call: { request: Req; metadata: grpc.Metadata }, cb: (e: grpc.ServiceError | null, v?: Req) => void) => void;

const TOKEN = 'fan-search-test-token';
const def = protoLoader.fromJSON(identityV1Identity as Parameters<typeof protoLoader.fromJSON>[0], { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true });
// type-escape: grpc.loadPackageDefinition의 반환은 중첩 이름공간이라 타입이 없다(contracts 생성물 형식) SCR-066
const method = (grpc.loadPackageDefinition(def) as unknown as { peaket: { identity: { v1: { FanAccountService: grpc.ServiceClientConstructor } } } }).peaket.identity.v1.FanAccountService.service.SearchFanAccounts!;

function metadata(token: string, caller: string): grpc.Metadata {
  const md = new grpc.Metadata();
  md.set('x-peaket-internal-grpc-token', token);
  md.set('x-peaket-internal-grpc-caller', caller);
  return md;
}

/** 처리기를 포트 없이 부르되 요청과 답은 계약 직렬화를 지나게 한다 */
function searchOverGrpc(request: Req, md = metadata(TOKEN, 'ops-svc')): Promise<{ code?: number; accounts?: Req[] }> {
  const handler = fanAccountHandlers({ accounts: new MemoryFanAccounts(FAN_SEEDS) }, undefined, { internalToken: TOKEN }).SearchFanAccounts as Unary;
  const wired = method.requestDeserialize(method.requestSerialize(request)) as Req;
  return new Promise((resolve) => {
    handler({ request: wired, metadata: md }, (err, body) => resolve(err ? { code: err.code } : { accounts: (method.responseDeserialize(method.responseSerialize(body!)) as { accounts: Req[] }).accounts }));
  });
}

describe('SCR-066 FanAccountService.SearchFanAccounts', () => {
  test('SCR-066 ② 맞는 계정을 가린 값으로 주고, 없으면 빈 목록이다', async () => {
    const { accounts } = await searchOverGrpc({ phone: '010-0000-3333', limit: 21 });
    expect(accounts!.map((a) => [a.member_code, a.status, a.name_masked, a.phone_masked, a.email_masked])).toEqual([['PK3-0003', 'ACTIVE', '김**트', '****3333', 't***@example.test']]);
    expect(await searchOverGrpc({ name: '없는이름', limit: 21 })).toEqual({ accounts: [] });
  });

  test('SCR-066 ② 찾는 값이 둘이거나 없거나 개수가 1~21 밖이면 INVALID_ARGUMENT다', async () => {
    for (const bad of [{ limit: 21 }, { name: '김테스트', email: 'first@example.test', limit: 21 }, { name: '김테스트' }, { name: '김테스트', limit: 22 }]) {
      expect(await searchOverGrpc(bad), JSON.stringify(bad)).toEqual({ code: grpc.status.INVALID_ARGUMENT });
    }
  });

  test('SCR-066 ② 토큰이 틀리면 UNAUTHENTICATED, ops-svc가 아니면 PERMISSION_DENIED다', async () => {
    const request = { name: '김테스트', limit: 21 };
    expect(await searchOverGrpc(request, metadata('wrong', 'ops-svc'))).toEqual({ code: grpc.status.UNAUTHENTICATED });
    expect(await searchOverGrpc(request, metadata(TOKEN, 'core-svc'))).toEqual({ code: grpc.status.PERMISSION_DENIED });
  });
});

describe('SCR-066 팬 찾기 SQL', () => {
  const migration = (name: string) => readFileSync(new URL(`../migrations/${name}`, import.meta.url), 'utf8').replaceAll('"', '');

  test('SCR-066 ② 찾기 식이 색인 식과 글자까지 같다(다르면 색인을 쓰지 못한다)', async () => {
    const sent: string[] = [];
    const execute = async (query: SQL) => {
      sent.push(new PgDialect().sqlToQuery(query).sql);
      return { rows: [] };
    };
    // type-escape: 보낸 SQL 글만 받아 적는다. 답을 내는 짝은 test-int/fan-search.int.test.ts의 PostgreSQL이다 SCR-066
    const accounts = new DrizzleFanAccounts({ db: { execute } } as unknown as Database);
    const indexed: [FanSearchTerm['by'], string, string][] = [
      ['name', '0066_account_booker_name_idx.sql', 'normalize(btrim(saved_booker_name), NFC)'],
      ['phone', '0044_authority_subject_lookup.sql', "regexp_replace(phone, '[^0-9]', '', 'g')"],
      ['email', '0044_authority_subject_lookup.sql', 'lower(email)'],
    ];
    for (const [by, file, expression] of indexed) {
      await accounts.search({ by, value: 'x' }, 21);
      expect(sent.at(-1), by).toContain(`${expression} = $1`);
      expect(migration(file), by).toContain(`ON account (${expression}`);
    }
  });

  test('SCR-066 ② 질의가 실패하면 찾은 값이 없는 오류로 바꿔 던진다', async () => {
    const execute = async () => {
      throw new DrizzleQueryError('select … = $1', ['김테스트'], Object.assign(new Error('timeout'), { code: '57014' }));
    };
    // type-escape: 실패만 흉내 내는 대역이다 SCR-066
    const accounts = new DrizzleFanAccounts({ db: { execute } } as unknown as Database);
    const failure = await accounts.search({ by: 'name', value: '김테스트' }, 21).then(() => undefined, (e: unknown) => e as Error);
    expect(failure?.message).toBe('팬 계정 찾기 질의가 실패했다 (57014)');
    expect(failure?.cause).toBeUndefined();
    expect(failure?.stack).not.toContain('김테스트');
  });
});
