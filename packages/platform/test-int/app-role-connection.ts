// 통합 시험의 서비스 연결을 앱 역할로 돌린다(F-09-2, BAS-060 FAG ⑥⑦, 계획 docs/review/plans/FIX-app-role-grants-2026-12-14.md §3.4).
// 통합 시험은 컨테이너의 슈퍼유저 주소를 그대로 서비스에 준다. 슈퍼유저는 권한 검사를 지나치므로, 서비스 문장에 권한이 빠져도 모두 통과한다.
// 그래서 pg 연결을 가로채, 마이그레이션이 끝난 네 서비스 DB에 붙는 서비스 연결을 `<서비스>_app` 역할로 연다. 시험 파일은 고치지 않는다.
//
// 연결의 종류는 이름(application_name)으로 가른다.
//   - 이름이 없거나 `admin`·`locker`가 든 이름: 시험의 씨앗·확인용. 그대로 둔다(서비스 코드의 연결 이름에는 이 낱말이 없다)
//   - `…-migrate`: 마이그레이션. 끝나면 그 DB를 '마이그레이션이 끝난 DB'로 적는다
//   - `…-relay`·`…-maintenance`·`…-maint`: 릴레이·정비 연결. 자기 역할이 따로 있어(partition-functions·app-role-grants 시험이 본다) 그대로 둔다
//   - 그 밖의 이름: 서비스 연결. 앱 역할로 연다. 바꾸지 못하면 연결이 실패한다(조용히 슈퍼유저로 돌지 않는다)
// 서비스 연결로 온 문장 가운데 시험만 보내는 것(DDL, 파티션 정비, 잠금 기다림 확인)은 그 문장만 슈퍼유저로 돌린다.
// 서비스 소스에 DDL이 없는 것은 tools/ci/app-role-grants.mjs가 본다.
import pg from 'pg';

/** 서비스마다 그 DB에만 있는 표. 한 시험이 여러 서비스의 DB를 띄워도 표로 가른다 */
const SIGNATURES: Record<string, string> = {
  identity: 'identity_verification',
  payment: 'payment_confirm_job',
  purchase: 'purchase_order',
  ticket: 'ticket_issue_guard',
};

const MIGRATE = /-migrate$/;
const SEED = /(^|[-_])(admin|locker)([-_]|$)/;
const OTHER_ROLE = /-(outbox-)?relay$|-maint(enance)?$/;

export type ConnectionKind = 'seed' | 'migrate' | 'other-role' | 'service';
export function kindOf(applicationName: string | undefined): ConnectionKind {
  if (!applicationName || SEED.test(applicationName)) return 'seed';
  if (MIGRATE.test(applicationName)) return 'migrate';
  return OTHER_ROLE.test(applicationName) ? 'other-role' : 'service';
}

/** 시험만 보내는 문장. 서비스 연결로 와도 그 문장만 슈퍼유저로 돌린다 */
const TEST_ONLY = [
  /^(create|alter|drop|truncate|comment|grant|revoke|vacuum|analyze|reindex|do)\b/i,
  /\bpeaket_partition_(attach|drop)\b|\bpg_has_role\(current_user\b/i,
  /\bpg_(stat_activity|locks|blocking_pids)\b/i,
];
export const isTestOnly = (text: string): boolean => {
  const head = text.replace(/^(\s+|--[^\n]*\n|\/\*[\s\S]*?\*\/)+/, '');
  return TEST_ONLY.some((re) => re.test(head));
};

export interface AppRoleReport {
  /** 앱 역할로 연 연결의 역할 이름 → 수 */
  app: Record<string, number>;
  /** 마이그레이션이 끝나지 않았거나 네 서비스의 DB가 아니어서 그대로 둔 서비스 연결 */
  untouched: number;
  /** 슈퍼유저로 돌린 시험 전용 문장 */
  testOnly: number;
}

export interface AppRoleHook {
  report(): AppRoleReport;
  uninstall(): void;
}

interface Parameters {
  user: string;
  host: string;
  port: number;
  database: string;
  password: string | null;
  application_name?: string;
  options?: string;
}
/** pg가 공개하지 않는 칸. 연결하기 전에 시작 값을 고칠 자리가 이것뿐이다(@types/pg에 없다) */
const parametersOf = (c: pg.Client): Parameters => Reflect.get(c, 'connectionParameters') as Parameters;

type AnyFunction = (...args: unknown[]) => unknown;

/**
 * 이 프로세스의 pg 연결을 가로챈다. 한 시험 파일에 한 번 부른다
 * @param o.pending 이 파일이 아직 앱 역할로 돌지 못하면 true. 아무것도 바꾸지 않는다
 */
export function installAppRole(o: { pending?: boolean } = {}): AppRoleHook {
  const proto = pg.Client.prototype;
  const originals = { connect: proto.connect as AnyFunction, query: proto.query as AnyFunction, end: proto.end as AnyFunction };
  const report: AppRoleReport = { app: {}, untouched: 0, testOnly: 0 };
  /** DB 주소 → 앱 역할. 마이그레이션이 끝난 DB만 적는다 */
  const migrated = new Map<string, string>();
  /** 접속 로그인이 슈퍼유저인지(서버·사용자마다 한 번만 묻는다). 슈퍼유저가 아닌 로그인은 앱 역할로 바꾸지 않는다 */
  const superUsers = new Map<string, boolean>();
  const roles = new WeakMap<pg.Client, string>();
  const waiting = new WeakSet<pg.Client>();
  const keyOf = (p: Parameters) => `${p.host}:${p.port}/${p.database}`;
  const userKeyOf = (p: Parameters) => `${p.host}:${p.port}/${p.user}`;

  /** 슈퍼유저로 따로 붙어 그 DB가 어느 서비스의 것이고 마이그레이션(끝의 db/roles.sql까지)이 끝났는지 본다 */
  async function lookUp(p: Parameters): Promise<{ role?: string; super: boolean }> {
    const knownSuper = superUsers.get(userKeyOf(p));
    if (knownSuper === false) return { super: false };
    const knownRole = migrated.get(keyOf(p));
    if (knownSuper === true && knownRole) return { role: knownRole, super: true };
    const c = new pg.Client({ host: p.host, port: p.port, user: p.user, password: p.password ?? undefined, database: p.database });
    await (originals.connect.call(c) as Promise<unknown>);
    try {
      const who = (await originals.query.call(c, 'select rolsuper as super from pg_roles where rolname = current_user')) as { rows: { super: boolean }[] };
      const isSuper = who.rows[0]?.super === true;
      superUsers.set(userKeyOf(p), isSuper);
      if (!isSuper) return { super: false };
      const sides = Object.entries(SIGNATURES).map(([service, table]) => `('${service}', to_regclass('public.${table}'))`);
      const { rows } = (await originals.query.call(
        c,
        `select s.name || '_app' as role,
                case when to_regrole(s.name || '_outbox_relay') is null then false else has_table_privilege(s.name || '_outbox_relay', 'public.outbox', 'SELECT') end as done
         from (values ${sides.join(', ')}) as s(name, found) where s.found is not null and to_regclass('public.outbox') is not null`,
      )) as { rows: { role: string; done: boolean }[] };
      if (rows.length > 1) throw new Error(`한 DB에 두 서비스의 표가 있다: ${rows.map((r) => r.role).join(', ')}`);
      const found = rows[0];
      if (!found?.done) return { super: true };
      migrated.set(keyOf(p), found.role);
      return { role: found.role, super: true };
    } finally {
      await (originals.end.call(c) as Promise<unknown>);
    }
  }

  const useRole = (c: pg.Client, role: string) => {
    roles.set(c, role);
    waiting.delete(c);
    report.app[role] = (report.app[role] ?? 0) + 1;
  };

  async function prepare(c: pg.Client): Promise<void> {
    const p = parametersOf(c);
    if (o.pending || kindOf(p.application_name) !== 'service') return;
    const found = await lookUp(p);
    if (!found.role) {
      report.untouched += 1;
      // 슈퍼유저로 붙는 서비스 연결이 아직 마이그레이션되지 않은 DB면 마이그레이션이 끝난 뒤의 첫 문장부터 앱 역할이다.
      // 슈퍼유저가 아닌 로그인(정비 로그인 등)은 그대로 두고 나중에도 바꾸지 않는다
      if (found.super) waiting.add(c);
      return;
    }
    p.options = [p.options, `-c role=${found.role}`].filter(Boolean).join(' ');
    useRole(c, found.role);
  }

  const connect = function (this: pg.Client, callback?: (error: Error | null, client?: pg.Client) => void): unknown {
    const connected = prepare(this).then(() => originals.connect.call(this) as Promise<unknown>);
    if (!callback) return connected;
    connected.then(
      () => callback(null, this),
      (error: Error) => callback(error),
    );
    return undefined;
  };

  const query = function (this: pg.Client, ...args: unknown[]): unknown {
    const send = (...a: unknown[]) => originals.query.apply(this, a);
    const quietly = (text: string) => void (send(text) as Promise<unknown>).catch(() => undefined);
    // 마이그레이션보다 먼저 연 서비스 연결은 마이그레이션이 끝난 뒤의 첫 문장부터 앱 역할이다
    if (waiting.has(this)) {
      const role = migrated.get(keyOf(parametersOf(this)));
      if (role) {
        useRole(this, role);
        quietly(`set role "${role}"`);
      }
    }
    const role = roles.get(this);
    const first = args[0];
    const text = typeof first === 'string' ? first : (first as { text?: unknown } | undefined)?.text;
    if (!role || typeof text !== 'string' || !isTestOnly(text)) return send(...args);
    report.testOnly += 1;
    // 한 연결의 문장은 보낸 차례로 돈다. 트랜잭션이 되돌아가면 역할도 되돌아간다
    quietly('set role none');
    const result = send(...args);
    quietly(`set role "${role}"`);
    return result;
  };

  const end = async function (this: pg.Client, callback?: (error?: Error) => void): Promise<void> {
    const p = parametersOf(this);
    await (originals.end.call(this) as Promise<unknown>);
    if (!o.pending && kindOf(p.application_name) === 'migrate') await lookUp(p).catch(() => undefined);
    callback?.();
  };

  Object.assign(proto, { connect, query, end });
  return { report: () => report, uninstall: () => void Object.assign(proto, originals) };
}
