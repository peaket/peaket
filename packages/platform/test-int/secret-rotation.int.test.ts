// D-T34 ①~③ 로컬 통합 시험: 교대 사용자 둘의 SCRAM 비밀·세대별 인증(F-09-3) 및 교대 교체 흐름(F-09-4).
// 정본: docs/devops.md §8.3·D-T34, docs/security/secrets-and-keys.md:10.
// Docker 엔진이 필요하다: 시험이 실제 PostgreSQL 컨테이너를 띄운다.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import pg, { type Client } from 'pg';
import { startPostgres, type PostgresContainer } from './postgres.js';
import {
  alternatingUsers,
  connectWithSecretRetry,
  isAuthFailure,
  rotateDbSecret,
  scramSha256Verifier,
  type RotationPorts,
} from '../src/secret-rotation.js';

describe('D-T34 저장소 비밀 교대 사용자', () => {
  const USERS = alternatingUsers('purchase_app');
  const SALT = Buffer.from('W22ZaJ0SNY7soEsUEjb6gQ==', 'base64');
  const PASSWORDS = {
    first: 'first-generation-password',
    second: 'second-generation-password',
    third: 'third-generation-password',
    cloneFirst: 'clone-first-generation-password',
    cloneSecond: 'clone-second-generation-password',
  };

  let container: PostgresContainer;
  let admin: Client;

  async function setPassword(user: string, password: string): Promise<void> {
    const verifier = scramSha256Verifier(password, SALT, 4096);
    await admin.query(`alter role ${user} with login password '${verifier.replaceAll("'", "''")}'`);
  }

  async function tryConnect(user: string, password: string): Promise<{ ok: true; client: pg.Client } | { ok: false; error: unknown }> {
    const client = new pg.Client({
      host: container.host,
      port: container.port,
      user,
      password,
      database: 'peaket',
      connectionTimeoutMillis: 3000,
    });
    try {
      await client.connect();
      await client.query('select 1');
      return { ok: true, client };
    } catch (error) {
      await client.end().catch(() => {});
      return { ok: false, error };
    }
  }

  async function close(result: { ok: true; client: pg.Client }): Promise<void> {
    await result.client.end().catch(() => {});
  }

  beforeAll(async () => {
    container = await startPostgres();
    admin = new pg.Client({ connectionString: container.url });
    await admin.connect();
    for (const user of USERS) {
      await admin.query(`drop role if exists ${user}`);
      await admin.query(`create role ${user} login`);
    }
  }, 120_000);

  beforeEach(async () => {
    await setPassword(USERS[0], PASSWORDS.first);
    await setPassword(USERS[1], PASSWORDS.cloneFirst);
  });

  afterAll(async () => {
    await admin?.end().catch(() => {});
    container?.stop();
  });

  test('D-T34 ① 교체 직후 옛 판·새 판 사용자가 모두 새 연결을 맺는다', async () => {
    // 첫 세대: 두 사용자 모두 접속한다.
    const first = await tryConnect(USERS[0], PASSWORDS.first);
    const cloneFirst = await tryConnect(USERS[1], PASSWORDS.cloneFirst);
    expect(first.ok).toBe(true);
    expect(cloneFirst.ok).toBe(true);
    if (first.ok) await close(first);
    if (cloneFirst.ok) await close(cloneFirst);

    // 첫 교체: active 사용자의 비밀만 바꾼다. 목록에는 두 사용자가 모두 있다.
    await setPassword(USERS[0], PASSWORDS.second);
    const rotated = await tryConnect(USERS[0], PASSWORDS.second);
    const previous = await tryConnect(USERS[1], PASSWORDS.cloneFirst);
    expect(rotated.ok).toBe(true);
    expect(previous.ok).toBe(true);
    if (rotated.ok) await close(rotated);
    if (previous.ok) await close(previous);
  });

  test('D-T34 ② 새 판 비밀이 목록 재읽기보다 늦어도 연결 재시도 안에서 성공하고 실패 수만 남는다', async () => {
    // 옛 연결을 유지한 채 active 사용자의 비밀을 바꾼다. 실행 중 연결은 끊기지 않는다.
    const held = await tryConnect(USERS[0], PASSWORDS.first);
    expect(held.ok).toBe(true);
    await setPassword(USERS[0], PASSWORDS.second);

    let failures = 0;
    let connected = false;
    // 재시도 간격(20초×3=60초)과 RELOAD는 정적 시험이 본다. 여기서는 새 비밀이 몇 번 실패해도
    // 재시도 안에서 성공하는지만 본다(PgBouncer 목록 재읽기 전이면 1~2회 실패할 수 있다).
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const result = await tryConnect(USERS[0], PASSWORDS.second);
      if (result.ok) {
        connected = true;
        await close(result);
        break;
      }
      failures += 1;
      expect(isAuthFailure(result.error)).toBe(true);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(connected).toBe(true);
    expect(failures).toBeLessThanOrEqual(2);
    if (held.ok) {
      const alive = await held.client.query('select 1');
      expect(alive.rowCount).toBe(1);
      await close(held);
    }

    // 이전 세대 사용자도 아직 접속한다(목록에 남아 있다).
    const previous = await tryConnect(USERS[1], PASSWORDS.cloneFirst);
    expect(previous.ok).toBe(true);
    if (previous.ok) await close(previous);
  });

  test('D-T34 ③ 두 번째 교체 뒤 첫 판 비밀은 거절되고 재시작한 파드는 실패가 0이다', async () => {
    // 첫 교체: active 사용자.
    await setPassword(USERS[0], PASSWORDS.second);
    // 재시작 잡이 교체 사이에 파드를 다시 띄운 판: 지금 비밀로 다시 붙는다.
    const restarted = await tryConnect(USERS[0], PASSWORDS.second);
    let restartFailures = 0;
    if (!restarted.ok) restartFailures += 1;
    expect(restartFailures).toBe(0);
    if (restarted.ok) await close(restarted);

    // 두 번째 교체: clone 사용자. 이제 첫 세대 비밀은 어느 사용자와도 맞지 않는다.
    await setPassword(USERS[1], PASSWORDS.cloneSecond);
    const cloneRotated = await tryConnect(USERS[1], PASSWORDS.cloneSecond);
    const activeStill = await tryConnect(USERS[0], PASSWORDS.second);
    expect(cloneRotated.ok).toBe(true);
    expect(activeStill.ok).toBe(true);
    if (cloneRotated.ok) await close(cloneRotated);
    if (activeStill.ok) await close(activeStill);

    let failures = 0;
    const stale = await tryConnect(USERS[0], PASSWORDS.first);
    if (!stale.ok) {
      failures += 1;
      expect(isAuthFailure(stale.error)).toBe(true);
    }
    expect(failures).toBe(1);

    // 세 번째 교체 뒤에도 지금 세대(third)와 직전 세대(cloneSecond)는 접속한다.
    await setPassword(USERS[0], PASSWORDS.third);
    const third = await tryConnect(USERS[0], PASSWORDS.third);
    const previous = await tryConnect(USERS[1], PASSWORDS.cloneSecond);
    expect(third.ok).toBe(true);
    expect(previous.ok).toBe(true);
    if (third.ok) await close(third);
    if (previous.ok) await close(previous);
  });
});

describe('D-T34 실제 PostgreSQL 교체', () => {
  let container: PostgresContainer;
  const SECRET_ID = 'peaket/purchase/db';
  const CLONE = 'purchase_app_clone';
  const APP = 'purchase_app';

  async function admin(): Promise<pg.Client> {
    const client = new pg.Client({ connectionString: container.url, application_name: 'peaket-secret-rotation-int' });
    await client.connect();
    return client;
  }

  async function connectAs(user: string, password: string): Promise<string> {
    const client = new pg.Client({ connectionString: container.urlFor(user, password), connectionTimeoutMillis: 3_000 });
    await client.connect();
    try {
      const result = await client.query<{ current_user: string }>('select current_user');
      return result.rows[0]!.current_user;
    } finally {
      await client.end().catch(() => {});
    }
  }

  class IntSecrets {
    readonly versions = new Map<string, { id: string; value: { username: string; password: string }; stage?: 'AWSCURRENT' | 'AWSPREVIOUS' }>();
    currentId = 'v0';
    constructor(username: string, password: string) {
      this.versions.set('v0', { id: 'v0', value: { username, password }, stage: 'AWSCURRENT' });
    }
    describe() {
      const previous = [...this.versions.values()].find((v) => v.stage === 'AWSPREVIOUS');
      return Promise.resolve({ currentVersionId: this.currentId, previousVersionId: previous?.id });
    }
    get(_id: string, versionId: string) {
      const version = this.versions.get(versionId);
      return version ? Promise.resolve(version.value) : Promise.reject(new Error(`없는 판: ${versionId}`));
    }
    put(_id: string, token: string, value: { username: string; password: string }) {
      this.versions.set(token, { id: token, value });
      return Promise.resolve({ versionId: token });
    }
    updateStage(_id: string, versionId: string, stage: 'AWSCURRENT' | 'AWSPREVIOUS') {
      if (stage === 'AWSCURRENT') {
        for (const version of this.versions.values()) if (version.stage === 'AWSCURRENT' && version.id !== versionId) version.stage = 'AWSPREVIOUS';
        this.currentId = versionId;
      }
      const target = this.versions.get(versionId);
      if (target) target.stage = stage;
      return Promise.resolve();
    }
    lastValue() {
      return this.versions.get(this.currentId)!.value;
    }
  }

  beforeAll(async () => {
    container = await startPostgres();
  });

  afterAll(() => {
    container.stop();
  });

  beforeEach(async () => {
    const client = await admin();
    for (const role of [CLONE, APP]) {
      await client.query(`DROP ROLE IF EXISTS ${role}`).catch(() => {});
      await client.query(`CREATE ROLE ${role} LOGIN`);
    }
    await client.end();
  });

  function ports(secrets: IntSecrets, options: { metrics?: { name: string; labels?: Record<string, string> }[] } = {}) {
    const userlist = new Map<string, string>();
    const p: RotationPorts = {
      secrets: {
        describe: () => secrets.describe(),
        get: (id, versionId) => secrets.get(id, versionId),
        put: (id, token, value) => secrets.put(id, token, value),
        updateStage: (id, versionId, stage) => secrets.updateStage(id, versionId, stage),
      },
      database: {
        alterRolePassword: async (username, verifier) => {
          const client = await admin();
          try {
            await client.query(`ALTER ROLE ${username} PASSWORD '${verifier.replace(/'/g, "''")}'`);
          } finally {
            await client.end();
          }
        },
      },
      pgbouncer: {
        readUserlist: () => Promise.resolve([...userlist].map(([user, verifier]) => `"${user}" "${verifier}"`).join('\n') + '\n'),
        writeUserlist: async (text) => {
          userlist.clear();
          for (const line of text.split('\n')) {
            const match = /^"([^"]+)"\s+"([^"]+)"$/.exec(line.trim());
            if (match) userlist.set(match[1]!, match[2]!);
          }
        },
        reload: () => Promise.resolve(),
        testConnect: async (username, password) => {
          await connectAs(username, password);
        },
      },
      metrics: { increment: (name, labels) => options.metrics?.push({ name, labels }) },
    };
    return p;
  }

  test('D-T34 ① 교체 뒤 옛 판·새 판 사용자 모두 실제 PostgreSQL에 새 연결을 맺는다', async () => {
    const secrets = new IntSecrets(APP, 'first-password');
    await setPassword(APP, 'first-password');
    await setPassword(CLONE, 'clone-password');
    const result = await rotateDbSecret({ secretId: SECRET_ID, clientRequestToken: 'int-token-1', ports: ports(secrets) });
    expect(result.rotatedUser).toBe(CLONE);
    expect(result.previousUser).toBe(APP);
    const newValue = secrets.lastValue();
    expect(await connectAs(APP, 'first-password')).toBe(APP);
    expect(await connectAs(CLONE, newValue.password)).toBe(CLONE);
  });

  test('D-T34 ② 목록 반영 전에 새 판을 받은 파드의 연결 풀이 재시도해 성공한다', async () => {
    const metrics: { name: string; labels?: Record<string, string> }[] = [];
    const secrets = new IntSecrets(APP, 'first-password');
    await setPassword(APP, 'first-password');
    await setPassword(CLONE, 'clone-password');
    const rotated = await rotateDbSecret({ secretId: SECRET_ID, clientRequestToken: 'int-token-2', ports: ports(secrets, { metrics }) });
    const newValue = secrets.lastValue();
    let stale = true;
    const result = await connectWithSecretRetry({
      password: newValue.password,
      connect: async (password) => {
        if (stale) {
          stale = false;
          throw new Error('AUTH_FAILED');
        }
        await connectAs(rotated.rotatedUser, password);
      },
      retryDelaysMs: [0, 0, 0],
      metrics: { increment: (name, labels) => metrics.push({ name, labels }) },
    });
    expect(result.attempts).toBe(2);
    expect(metrics.filter((m) => m.name === 'datastore_auth_failures_total')).toHaveLength(1);
    expect(await connectAs(rotated.rotatedUser, newValue.password)).toBe(CLONE);
  });

  test('D-T34 ③ 두 번째 교체 뒤 첫 판 비밀번호는 실제 PostgreSQL에서 거절된다', async () => {
    const metrics: { name: string; labels?: Record<string, string> }[] = [];
    const secrets = new IntSecrets(APP, 'first-password');
    await setPassword(APP, 'first-password');
    await setPassword(CLONE, 'clone-password');
    await rotateDbSecret({ secretId: SECRET_ID, clientRequestToken: 'int-token-3', ports: ports(secrets, { metrics }) });
    const refreshed = secrets.lastValue();
    await rotateDbSecret({ secretId: SECRET_ID, clientRequestToken: 'int-token-4', ports: ports(secrets, { metrics }) });
    await expect(connectAs(APP, 'first-password')).rejects.toMatchObject({ code: '28P01' });
    expect(await connectAs(refreshed.username, refreshed.password)).toBe(CLONE);
  });

  /** 역할의 비밀번호를 실제 SCRAM 검증기로 바꾼다(초기 상태를 만든다) */
  async function setPassword(user: string, password: string) {
    const verifier = scramSha256Verifier(password, Buffer.from('0123456789abcdef'));
    const client = await admin();
    try {
      await client.query(`ALTER ROLE ${user} PASSWORD '${verifier.replace(/'/g, "''")}'`);
    } finally {
      await client.end();
    }
  }
});
