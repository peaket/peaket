// 저장소 비밀 교대 교체 시험(기능 F-09-4, D-T34 ①~③, ASVS v5.0.0-13.3.4, 계획 docs/review/plans/F-09-4.md §5·§6).
// 실제 PostgreSQL·PgBouncer를 쓰지 않고, SCRAM 검증기와 PgBouncer 사용자 목록을 모의한다.
// 실제 무대 실행은 packages/platform/test-int/secret-rotation.int.test.ts(구현 차례, 이번 턴 미실행)가 맡는다.
import { createHash, createHmac, pbkdf2Sync } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import {
  connectWithSecretRetry,
  parseScramVerifier,
  rotateDbSecret,
  scramSha256Verifier,
  upsertUserlistLine,
  type RotationPorts,
  type SecretRotationError,
} from '../src/secret-rotation.js';

const ITERATIONS = 4096;

/** PostgreSQL SCRAM-SHA-256 검증기를 표준 알고리즘으로 직접 확인한다(구현을 믿지 않는다) */
function verifyPassword(password: string, verifier: string): boolean {
  const parsed = parseScramVerifier(verifier);
  const salted = pbkdf2Sync(password, parsed.salt, parsed.iterations, 32, 'sha256');
  const clientKey = createHmac('sha256', salted).update('Client Key').digest();
  const storedKey = createHash('sha256').update(clientKey).digest();
  return storedKey.equals(parsed.storedKey);
}

class FakeSecrets {
  readonly versions = new Map<string, { id: string; value: { username: string; password: string }; stage?: 'AWSCURRENT' | 'AWSPREVIOUS' }>();
  readonly putCalls: { secretId: string; token: string; value: { username: string; password: string } }[] = [];
  readonly stageCalls: { versionId: string; stage: 'AWSCURRENT' | 'AWSPREVIOUS' }[] = [];
  currentId: string;
  failPut = false;
  failStage = false;

  constructor(username: string, password: string) {
    this.currentId = 'v0';
    this.versions.set('v0', { id: 'v0', value: { username, password }, stage: 'AWSCURRENT' });
  }

  describe(): Promise<{ currentVersionId?: string; previousVersionId?: string }> {
    const current = this.versions.get(this.currentId);
    const previous = [...this.versions.values()].find((v) => v.stage === 'AWSPREVIOUS');
    return Promise.resolve({ currentVersionId: current?.id, previousVersionId: previous?.id });
  }

  get(_secretId: string, versionId: string): Promise<{ username: string; password: string }> {
    const version = this.versions.get(versionId);
    if (!version) return Promise.reject(new Error(`없는 판: ${versionId}`));
    return Promise.resolve(version.value);
  }

  put(_secretId: string, token: string, value: { username: string; password: string }): Promise<{ versionId: string }> {
    if (this.failPut) return Promise.reject(new Error('put 실패'));
    this.putCalls.push({ secretId: _secretId, token, value });
    this.versions.set(token, { id: token, value });
    return Promise.resolve({ versionId: token });
  }

  updateStage(_secretId: string, versionId: string, stage: 'AWSCURRENT' | 'AWSPREVIOUS'): Promise<void> {
    if (this.failStage) return Promise.reject(new Error('stage 실패'));
    this.stageCalls.push({ versionId, stage });
    if (stage === 'AWSCURRENT') {
      for (const version of this.versions.values()) {
        if (version.stage === 'AWSCURRENT' && version.id !== versionId) version.stage = 'AWSPREVIOUS';
      }
      this.currentId = versionId;
    }
    const target = this.versions.get(versionId);
    if (target) target.stage = stage;
    return Promise.resolve();
  }

  lastPut() {
    return this.putCalls.at(-1);
  }
}

class FakeDatabase {
  readonly verifiers = new Map<string, string>();
  alterCalls = 0;
  fail = false;

  alterRolePassword(username: string, verifier: string): Promise<void> {
    this.alterCalls += 1;
    if (this.fail) return Promise.reject(new Error('ALTER ROLE 실패'));
    this.verifiers.set(username, verifier);
    return Promise.resolve();
  }
}

class FakePgBouncer {
  readonly users = new Map<string, string>();
  reloadCalls = 0;
  reloadError: Error | undefined;
  /** reload가 끝났는데 아직 목록이 반영되지 않은 한 번의 시험 접속을 흉내 낸다(D-T34 ②) */
  staleOnceAfterReload = false;
  rejectUser: string | undefined;

  readUserlist(): Promise<string> {
    return Promise.resolve([...this.users].map(([user, verifier]) => `"${user}" "${verifier}"`).join('\n') + '\n');
  }

  writeUserlist(text: string): Promise<void> {
    this.users.clear();
    for (const line of text.split('\n')) {
      const match = /^"([^"]+)"\s+"([^"]+)"$/.exec(line.trim());
      if (match) this.users.set(match[1]!, match[2]!);
    }
    return Promise.resolve();
  }

  reload(): Promise<void> {
    this.reloadCalls += 1;
    if (this.reloadError) return Promise.reject(this.reloadError);
    return Promise.resolve();
  }

  testConnect(username: string, password: string): Promise<void> {
    if (this.rejectUser === username) return Promise.reject(new Error('AUTH_FAILED'));
    if (this.staleOnceAfterReload) {
      this.staleOnceAfterReload = false;
      return Promise.reject(new Error('AUTH_FAILED'));
    }
    const verifier = this.users.get(username);
    if (!verifier || !verifyPassword(password, verifier)) return Promise.reject(new Error('AUTH_FAILED'));
    return Promise.resolve();
  }
}

function ports(options: { username?: string; password?: string; clonePassword?: string; secretId?: string } = {}) {
  const username = options.username ?? 'purchase_app';
  const password = options.password ?? 'first-password';
  const clonePassword = options.clonePassword ?? 'clone-password';
  const secretId = options.secretId ?? 'peaket/purchase/db';
  const secrets = new FakeSecrets(username, password);
  const database = new FakeDatabase();
  const pgbouncer = new FakePgBouncer();
  const metrics: { name: string; labels?: Record<string, string> }[] = [];
  // 빈 비밀번호는 '모양이 틀린 비밀' 시험의 입력이다. 대역의 기존 검증기는 만들 수 있어야 하므로 채워 둔다.
  database.verifiers.set(username, scramSha256Verifier(password || 'unused', Buffer.alloc(16, 1)));
  database.verifiers.set(`${username}_clone`, scramSha256Verifier(clonePassword, Buffer.alloc(16, 2)));
  pgbouncer.users.set(username, database.verifiers.get(username)!);
  pgbouncer.users.set(`${username}_clone`, database.verifiers.get(`${username}_clone`)!);
  const p: RotationPorts = {
    secrets: {
      describe: () => secrets.describe(),
      get: (id, versionId) => secrets.get(id, versionId),
      put: (id, token, value) => secrets.put(id, token, value),
      updateStage: (id, versionId, stage) => secrets.updateStage(id, versionId, stage),
    },
    database: { alterRolePassword: (user, verifier) => database.alterRolePassword(user, verifier) },
    pgbouncer: {
      readUserlist: () => pgbouncer.readUserlist(),
      writeUserlist: (text) => pgbouncer.writeUserlist(text),
      reload: () => pgbouncer.reload(),
      testConnect: (user, pass) => pgbouncer.testConnect(user, pass),
    },
    metrics: { increment: (name, labels) => metrics.push({ name, labels }) },
  };
  return { p, secrets, database, pgbouncer, metrics, secretId, username, password, clonePassword };
}

describe('D-T34 저장소 비밀 교대 교체', () => {
  test('D-T34 ① 교체 뒤 옛 판·새 판 사용자 모두 PgBouncer로 새 연결을 맺는다', async () => {
    const { p, secrets, database, pgbouncer, secretId } = ports();
    const result = await rotateDbSecret({ secretId, clientRequestToken: 'token-1', ports: p });
    const newValue = secrets.lastPut()!.value;
    expect(result.rotatedUser).toBe('purchase_app_clone');
    expect(result.previousUser).toBe('purchase_app');
    // 두 판 사용자 모두 인증된다
    await expect(pgbouncer.testConnect('purchase_app', 'first-password')).resolves.toBeUndefined();
    await expect(pgbouncer.testConnect('purchase_app_clone', newValue.password)).resolves.toBeUndefined();
    // DB와 PgBouncer 사용자 목록이 같은 검증기를 쓴다
    expect(database.verifiers.get('purchase_app_clone')).toBeDefined();
    expect(pgbouncer.users.get('purchase_app_clone')).toBe(database.verifiers.get('purchase_app_clone'));
    expect(pgbouncer.reloadCalls).toBe(1);
    // AWSCURRENT만 새 판으로 옮기고, 옛 판은 AWSPREVIOUS가 된다
    expect(secrets.stageCalls).toEqual([{ versionId: 'token-1', stage: 'AWSCURRENT' }]);
    expect(secrets.currentId).toBe('token-1');
    expect(secrets.versions.get('v0')!.stage).toBe('AWSPREVIOUS');
  });

  test('D-T34 ② 사용자 목록을 다시 읽기 전에 새 판을 받은 파드의 연결 풀이 재시도해 성공한다', async () => {
    const { p, pgbouncer, metrics, secretId } = ports();
    const rotated = await rotateDbSecret({ secretId, clientRequestToken: 'token-2', ports: p });
    // 파드가 새 판을 받았지만 PgBouncer가 아직 목록을 반영하지 않았다
    pgbouncer.staleOnceAfterReload = true;
    const newPassword = (await p.secrets.get(secretId, rotated.versionId)).password;
    const result = await connectWithSecretRetry({
      password: newPassword,
      connect: (password) => pgbouncer.testConnect(rotated.rotatedUser, password),
      retryDelaysMs: [0, 0, 0],
      metrics: { increment: (name, labels) => metrics.push({ name, labels }) },
    });
    expect(result.attempts).toBe(2);
    expect(metrics.filter((m) => m.name === 'datastore_auth_failures_total')).toEqual([
      { name: 'datastore_auth_failures_total', labels: { store: 'pgbouncer' } },
    ]);
    expect(pgbouncer.reloadCalls).toBe(1);
  });

  test('D-T34 ③ 두 번째 교체 뒤 첫 판 비밀을 쥔 파드는 인증이 실패하고 SEV2 지표가 오른다', async () => {
    const { p, pgbouncer, metrics, secretId } = ports();
    const metricsForApp = { increment: (name: string, labels?: Record<string, string>) => metrics.push({ name, labels }) };
    const connectAsPod = async (user: string, password: string) => {
      try {
        await pgbouncer.testConnect(user, password);
        return 'ok';
      } catch {
        metricsForApp.increment('datastore_auth_failures_total', { store: 'pgbouncer' });
        return 'auth-failed';
      }
    };

    const first = await rotateDbSecret({ secretId, clientRequestToken: 'token-3', ports: p });
    const refreshedPod = { user: first.rotatedUser, password: (await p.secrets.get(secretId, first.versionId)).password };
    const second = await rotateDbSecret({ secretId, clientRequestToken: 'token-4', ports: p });
    expect(second.rotatedUser).toBe('purchase_app');

    // 두 번 교체 뒤 첫 판 비밀을 쥔 파드
    expect(await connectAsPod('purchase_app', 'first-password')).toBe('auth-failed');
    expect(metrics.filter((m) => m.name === 'datastore_auth_failures_total')).toHaveLength(1);
    // 교체 사이에 다시 뜬 파드(1차 교체의 새 판을 쥔다)는 실패 0
    expect(await connectAsPod(refreshedPod.user, refreshedPod.password)).toBe('ok');
    expect(metrics.filter((m) => m.name === 'datastore_auth_failures_total')).toHaveLength(1);
  });

  test('D-T34 ① SCRAM-SHA-256 검증기는 표준 시험 벡터와 같다', () => {
    const verifier = scramSha256Verifier('pencil', Buffer.from('W22ZaJ0SNY7soEsUEjb6gQ==', 'base64'), ITERATIONS);
    expect(verifier).toBe(
      'SCRAM-SHA-256$4096:W22ZaJ0SNY7soEsUEjb6gQ==$WG5d8oPm3OtcPnkdi4Uo7BkeZkBFzpcXkuLmtbsT4qY=:wfPLwcE6nTWhTAmQ7tl2KeoiWGPlZqQxSrmfPwDl2dU=',
    );
    expect(verifyPassword('pencil', verifier)).toBe(true);
    expect(verifyPassword('pencil2', verifier)).toBe(false);
    expect(parseScramVerifier(verifier).iterations).toBe(4096);
  });

  test('[ASVS v5.0.0-13.3.4] 교체는 DB → 사용자 목록 → RELOAD → 두 판 접속 → AWSCURRENT 순서다', async () => {
    const { p, secrets, database, pgbouncer, secretId } = ports();
    const order: string[] = [];
    const wrap = (name: string) => () => {
      order.push(name);
    };
    const originalAlter = database.alterRolePassword.bind(database);
    database.alterRolePassword = (user, verifier) => {
      wrap('db')();
      return originalAlter(user, verifier);
    };
    const originalWrite = pgbouncer.writeUserlist.bind(pgbouncer);
    pgbouncer.writeUserlist = (text) => {
      wrap('userlist')();
      return originalWrite(text);
    };
    const originalReload = pgbouncer.reload.bind(pgbouncer);
    pgbouncer.reload = () => {
      wrap('reload')();
      return originalReload();
    };
    const originalTest = pgbouncer.testConnect.bind(pgbouncer);
    pgbouncer.testConnect = (user, pass) => {
      order.push(`test:${user}`);
      return originalTest(user, pass);
    };
    const originalStage = secrets.updateStage.bind(secrets);
    secrets.updateStage = (id, versionId, stage) => {
      order.push(`stage:${stage}`);
      return originalStage(id, versionId, stage);
    };
    await rotateDbSecret({ secretId, clientRequestToken: 'token-5', ports: p });
    expect(order).toEqual(['db', 'userlist', 'reload', 'test:purchase_app_clone', 'test:purchase_app', 'stage:AWSCURRENT']);
  });

  test('실패하면 AWSCURRENT를 옮기지 않는다', async () => {
    const { p, secrets, pgbouncer, secretId } = ports();
    pgbouncer.reloadError = new Error('RELOAD 실패');
    await expect(rotateDbSecret({ secretId, clientRequestToken: 'token-6', ports: p })).rejects.toMatchObject({
      code: 'RELOAD',
    } satisfies Partial<SecretRotationError>);
    expect(secrets.currentId).toBe('v0');
    expect(secrets.stageCalls).toEqual([]);
    expect(secrets.putCalls).toEqual([]);
  });

  test('두 판 접속 확인이 계속 실패하면 TEST_CONNECT로 멈추고 지표를 시도마다 올린다', async () => {
    const { p, secrets, pgbouncer, metrics, secretId } = ports();
    pgbouncer.rejectUser = 'purchase_app_clone';
    await expect(
      rotateDbSecret({ secretId, clientRequestToken: 'token-7', ports: p, retryDelaysMs: [0, 0], maxAttempts: 2 }),
    ).rejects.toMatchObject({ code: 'TEST_CONNECT' } satisfies Partial<SecretRotationError>);
    expect(secrets.currentId).toBe('v0');
    expect(metrics.filter((m) => m.name === 'datastore_auth_failures_total')).toHaveLength(2);
  });

  test('비밀 값의 사용자 이름이 정본 꼴이 아니면 USER_PAIR로 멈춘다', async () => {
    const { p, secretId } = ports({ username: 'purchase-app' });
    await expect(rotateDbSecret({ secretId, clientRequestToken: 'token-8', ports: p })).rejects.toMatchObject({
      code: 'USER_PAIR',
    } satisfies Partial<SecretRotationError>);
  });

  test('현재 판이 없으면 SECRET_STAGE로 멈춘다', async () => {
    const { p, secrets, secretId } = ports();
    secrets.currentId = 'none';
    await expect(rotateDbSecret({ secretId, clientRequestToken: 'token-9', ports: p })).rejects.toMatchObject({
      code: 'SECRET_STAGE',
    } satisfies Partial<SecretRotationError>);
  });

  test('사용자 목록을 읽지 못하면 USERLIST로 멈춘다', async () => {
    const { p, secretId, pgbouncer } = ports();
    pgbouncer.readUserlist = () => Promise.reject(new Error('읽기 실패'));
    await expect(rotateDbSecret({ secretId, clientRequestToken: 'token-10', ports: p })).rejects.toMatchObject({
      code: 'USERLIST',
    } satisfies Partial<SecretRotationError>);
  });

  test('DB 비밀번호 변경이 실패하면 DB_PASSWORD로 멈추고 AWSCURRENT를 옮기지 않는다', async () => {
    const { p, secrets, database, secretId } = ports();
    database.fail = true;
    await expect(rotateDbSecret({ secretId, clientRequestToken: 'token-11', ports: p })).rejects.toMatchObject({
      code: 'DB_PASSWORD',
    } satisfies Partial<SecretRotationError>);
    expect(secrets.currentId).toBe('v0');
    expect(secrets.stageCalls).toEqual([]);
    expect(secrets.putCalls).toEqual([]);
  });

  test('비밀 값의 모양이 틀리면 SECRET_SHAPE로 멈춘다', async () => {
    const { p, secrets, secretId } = ports({ password: '' });
    await expect(rotateDbSecret({ secretId, clientRequestToken: 'token-12', ports: p })).rejects.toMatchObject({
      code: 'SECRET_SHAPE',
    } satisfies Partial<SecretRotationError>);
    expect(secrets.currentId).toBe('v0');
  });

  test('지표를 올리지 못하면 METRIC으로 멈추고 AWSCURRENT를 옮기지 않는다', async () => {
    const { p, secrets, pgbouncer, secretId } = ports();
    pgbouncer.rejectUser = 'purchase_app_clone';
    p.metrics.increment = () => {
      throw new Error('지표 저장소 실패');
    };
    await expect(rotateDbSecret({ secretId, clientRequestToken: 'token-13', ports: p, retryDelaysMs: [0] })).rejects.toMatchObject({
      code: 'METRIC',
    } satisfies Partial<SecretRotationError>);
    expect(secrets.currentId).toBe('v0');
  });

  test('앱 연결 풀 재시도가 모두 실패하면 마지막 오류로 멈추고 지표를 시도마다 올린다', async () => {
    const metrics: { name: string; labels?: Record<string, string> }[] = [];
    let attempts = 0;
    await expect(
      connectWithSecretRetry({
        password: 'new-password',
        connect: () => {
          attempts += 1;
          return Promise.reject(new Error('AUTH_FAILED'));
        },
        retryDelaysMs: [0, 0],
        maxAttempts: 3,
        metrics: { increment: (name, labels) => metrics.push({ name, labels }) },
      }),
    ).rejects.toThrow('AUTH_FAILED');
    expect(attempts).toBe(3);
    expect(metrics.filter((m) => m.name === 'datastore_auth_failures_total')).toHaveLength(3);
  });
});

// CIFIX-2026-12-04 2.5(CodeQL js/polynomial-redos): 사용자 목록(auth_file)을 고치는 시간은 줄 수에 비례해야 한다.
// 끝 줄바꿈 지우기를 /\n+$/로 하면 줄바꿈이 길게 이어진 뒤 다른 글자가 올 때 제곱 시간이 걸린다(빈 줄 20만 개에 수십 초,
// 2026-12-04 실측 약 38~51초). 한도 2초는 줄 수에 비례하는 처리(실측 약 15ms)보다 넉넉히 크고, 제곱 시간보다는 한참 작다.
describe('CIFIX ④ D-T34 교대 사용자 줄 쓰기(upsertUserlistLine)는 빈 줄이 길게 이어진 auth_file에서도 짧은 시간에 끝난다', () => {
  const BLANK_LINES = 200_000;
  const LIMIT_MS = 2_000;
  const head = '"purchase_app" "SCRAM-SHA-256$4096:c2FsdA==$a2V5:c2VydmVy"\n';
  const blanks = '\n'.repeat(BLANK_LINES);

  /** 한 번 부르고 걸린 시간과 결과를 돌려준다 */
  function timed(text: string, username: string, verifier: string): { out: string; ms: number } {
    // real-time: 정규식 되돌아가기(ReDoS)는 실제 실행 시간으로만 드러난다. 가짜 시계로 잴 수 없다 CIFIX-2026-12-04
    const started = performance.now();
    const out = upsertUserlistLine(text, username, verifier);
    return { out, ms: performance.now() - started };
  }

  test('CIFIX ④ D-T34 ⓐ 사이에 빈 줄 20만 개가 든 목록에서 있는 사용자 줄을 바꾸면 2초 안에 끝나고, 다른 줄·빈 줄·순서를 지키며 끝 줄바꿈을 하나로 맞춘다', () => {
    const text = `${head}${blanks}"purchase_app_clone" "old-verifier"\n"pgbouncer_auth" "auth-verifier"\n\n\n`;
    const { out, ms } = timed(text, 'purchase_app_clone', 'new-verifier');
    expect(ms, `${Math.round(ms)}ms 걸렸다(한도 ${LIMIT_MS}ms)`).toBeLessThan(LIMIT_MS);
    const want = `${head}${blanks}"purchase_app_clone" "new-verifier"\n"pgbouncer_auth" "auth-verifier"\n`;
    // 끝부분을 먼저 견줘 틀렸을 때 어디가 다른지 보이게 하고, 그다음 글 전체를 견준다
    expect(out.slice(-120)).toBe(want.slice(-120));
    expect(out.length).toBe(want.length);
    expect(out === want, '결과 글이 기대와 다르다(줄 순서·빈 줄·끝 줄바꿈)').toBe(true);
  });

  test('CIFIX ④ D-T34 ⓑ 같은 목록에 없는 사용자를 더하면 2초 안에 끝나고, 끝에 그 줄 하나와 줄바꿈 하나를 붙인다', () => {
    const text = `${head}${blanks}"pgbouncer_auth" "auth-verifier"\n`;
    const { out, ms } = timed(text, 'purchase_app_clone', 'new-verifier');
    expect(ms, `${Math.round(ms)}ms 걸렸다(한도 ${LIMIT_MS}ms)`).toBeLessThan(LIMIT_MS);
    const want = `${head}${blanks}"pgbouncer_auth" "auth-verifier"\n"purchase_app_clone" "new-verifier"\n`;
    // 끝부분을 먼저 견줘 틀렸을 때 어디가 다른지 보이게 하고, 그다음 글 전체를 견준다
    expect(out.slice(-120)).toBe(want.slice(-120));
    expect(out.length).toBe(want.length);
    expect(out === want, '결과 글이 기대와 다르다(줄 순서·빈 줄·끝 줄바꿈)').toBe(true);
  });

  test('CIFIX ④ D-T34 ⓒ 끝의 줄바꿈만 하나로 줄이고 마지막 줄의 뒤 공백·\\r은 그대로 둔다(돌려주는 값은 지금과 같다, TRC-03)', () => {
    // 뒤 공백 + 줄바꿈 둘: 공백은 남고 줄바꿈만 하나가 된다
    expect(upsertUserlistLine('"purchase_app_clone" "old-verifier"\n"pgbouncer_auth" "auth-verifier"  \n\n', 'purchase_app_clone', 'new-verifier')).toBe(
      '"purchase_app_clone" "new-verifier"\n"pgbouncer_auth" "auth-verifier"  \n',
    );
    // \r\n 끝: 바꾼 줄은 새 줄 하나로 쓰고, 다른 줄의 \r은 남는다
    expect(upsertUserlistLine('"purchase_app_clone" "old-verifier"\r\n"pgbouncer_auth" "auth-verifier"\r\n', 'purchase_app_clone', 'new-verifier')).toBe(
      '"purchase_app_clone" "new-verifier"\n"pgbouncer_auth" "auth-verifier"\r\n',
    );
  });
});
