// v0 보안 추적 표(docs/security/asvs/v0-baseline.md) 가운데 특정 기능 시험에 들어가지 않는 규칙.
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { PAYMENT_KEY_PATTERN } from '../src/modules/booking/domain/booking.js';
import { EVENT_ID_PATTERN, MAX_SEATS_PER_HOLD, SEAT_ID_PATTERN } from '../src/modules/inventory/domain/inventory.js';

const REPO = resolve(import.meta.dirname, '..', '..', '..');
const SRC = join(REPO, 'services', 'v0-monolith', 'src');
/** 설계서의 v0 절 */
const v0Section = (path: string, heading: RegExp): string => {
  const text = readFileSync(join(REPO, path), 'utf8');
  const start = text.search(heading);
  expect(start, `${path}의 v0 절`).toBeGreaterThanOrEqual(0);
  return text.slice(start).split(/\n(?=## )/)[0]!;
};

describe('입력 규칙', () => {
  test('설계서에 적힌 입력 규칙의 경계가 코드가 받는 경계와 같다 [ASVS v5.0.0-2.1.1]', () => {
    const queue = v0Section('docs/features/queue-admission.md', /^## \d+\. v0 베이스라인/m);
    const seat = v0Section('docs/features/seat-hold.md', /^## \d+\. v0 베이스라인/m);
    const payment = v0Section('docs/features/payment.md', /^## \d+\. v0 베이스라인/m);

    const idLimit = Number(/회차 ID는 영숫자·`-`·`_` 1~(\d+)자만 받는다/.exec(queue)?.[1]);
    expect(EVENT_ID_PATTERN.test('a'.repeat(idLimit))).toBe(true);
    for (const bad of ['', 'a'.repeat(idLimit + 1), 'a{b}', '회차']) expect(EVENT_ID_PATTERN.test(bad), bad).toBe(false);

    const [, seats, seatIdLimit] = /본문 `\{seatIds\}`\(1~(\d+)개, 좌석 ID는 영숫자·`-`·`_` 1~(\d+)자\)/.exec(seat) ?? [];
    expect(MAX_SEATS_PER_HOLD).toBe(Number(seats));
    expect(SEAT_ID_PATTERN.test('a'.repeat(Number(seatIdLimit)))).toBe(true);
    for (const bad of ['', 'a'.repeat(Number(seatIdLimit) + 1), 'a b']) expect(SEAT_ID_PATTERN.test(bad), bad).toBe(false);

    const keyLimit = Number(/결제 참조는 출력 가능한 ASCII 1~(\d+)자/.exec(payment)?.[1]);
    expect(PAYMENT_KEY_PATTERN.test('!'.repeat(keyLimit))).toBe(true);
    for (const bad of ['', '!'.repeat(keyLimit + 1), '결제', 'a\nb']) expect(PAYMENT_KEY_PATTERN.test(bad), bad).toBe(false);
  });
});

describe('비밀', () => {
  afterEach(() => vi.unstubAllEnvs());

  const SECRET = 'do-not-print-me';
  const ENV = {
    PEAKET_V0_REDIS_URL: `redis://:${SECRET}@127.0.0.1:1`,
    PEAKET_V0_DATABASE_URL: `postgres://v0:${SECRET}@127.0.0.1:1/v0`,
    PEAKET_V0_ALLOWED_ORIGINS: 'https://www.peaket.example',
    PEAKET_V0_PG_URL: 'http://127.0.0.1:1',
    PG_SIMULATOR_SECRET_KEY: `sim_sk_${SECRET}`,
  };

  test.each(['PEAKET_V0_REDIS_URL', 'PEAKET_V0_DATABASE_URL', 'PG_SIMULATOR_SECRET_KEY'])('%s가 없으면 기본값으로 뜨지 않고 이름만 알리며 다른 비밀 값을 싣지 않는다 [ASVS v5.0.0-13.3.1]', { timeout: 60_000 }, async (missing) => {
    vi.resetModules();
    for (const [name, value] of Object.entries(ENV)) vi.stubEnv(name, name === missing ? '' : value);
    const error = await import('../src/main.js').then(
      () => undefined,
      (e: unknown) => e as Error,
    );
    expect(error?.message).toContain(missing);
    expect(error?.message).not.toContain(SECRET);
  });

  test('소스에 접속 주소의 비밀번호·결제사 키·개인 키가 없다 [ASVS v5.0.0-13.3.1]', () => {
    const files = readdirSync(SRC, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && e.name.endsWith('.ts'));
    expect(files.length).toBeGreaterThan(10);
    for (const f of files) expect(readFileSync(join(f.parentPath, f.name), 'utf8'), f.name).not.toMatch(/\b(?:postgres(?:ql)?|rediss?):\/\/[^\s'"`$]*:[^\s'"`$]+@|\b(?:sim|test|live)_g?sk_\w{6,}|BEGIN [A-Z ]*PRIVATE KEY/);
  });
});
