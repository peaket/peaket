// 총괄 계정이 모두 잠겼거나 한 명도 없을 때 쓰는 명령(ADR-0571 결정 4, docs/runbooks/RB-44.md). 서버가 아니라 사람이 한 번 돌린다.
// 쓰는 법(identity-svc 파드 안에서, 터미널로):
//   node dist/admin-break-glass.js status
//   node dist/admin-break-glass.js unlock-link --account <계정 ID> --incident <번호> --by <이름> --approved-by <이름>
//   node dist/admin-break-glass.js invite --email <업무 이메일> --name <표시 이름> --incident <번호> --by <이름> --approved-by <이름>
// 해제 링크는 터미널에만 찍는다. 터미널이 아니면(로그로 모일 수 있다) 멈춘다. 끝 코드: 0 했다, 1 거절했다, 2 잘못 불렀다.
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { createDatabase, systemClock } from '@peaket/platform';
import { AdminBreakGlass, adminAuthConfigFromEnv, BreakGlassInputError, type BreakGlassOutcome, DrizzleAdminAccountStore } from './modules/admin/index.js';

const REFUSED: Record<Extract<BreakGlassOutcome, { kind: 'REFUSED' }>['reason'], string> = {
  COMMANDER_AVAILABLE: '쓸 수 있는 총괄 계정이 있다. 그 사람이 관제 화면에서 재초대한다',
  NOT_LOCKED: '로그인 실패로 잠긴 총괄 계정이 아니다(보호 잠금이면 invite로 새 총괄을 부른 뒤 화면에서 재초대한다)',
  EMAIL_IN_USE: '이미 쓰는 이메일이다',
  ALREADY_DONE: '같은 인시던트와 같은 사람으로 이미 했다',
};

export async function runBreakGlass(argv: string[], d: { glass: AdminBreakGlass; print(line: string): void; terminal: boolean }): Promise<number> {
  let v;
  try {
    v = parseArgs({ args: argv, allowPositionals: true, options: { account: { type: 'string' }, email: { type: 'string' }, name: { type: 'string' }, incident: { type: 'string' }, by: { type: 'string' }, 'approved-by': { type: 'string' } } });
  } catch (e) {
    d.print(e instanceof Error ? e.message : String(e));
    return 2;
  }
  const o = v.values;
  const by = { incident: o.incident ?? '', requestedBy: o.by ?? '', approvedBy: o['approved-by'] ?? '' };
  try {
    switch (v.positionals[0]) {
      case 'status':
        for (const a of await d.glass.commanders()) d.print(`${a.accountId} ${a.status} 잠금=${a.lock} ${a.usable ? '쓸 수 있다' : '쓸 수 없다'}`);
        return 0;
      case 'unlock-link': {
        if (!d.terminal) {
          d.print('해제 링크는 터미널에서만 만든다(kubectl exec -it). 로그로 모이는 곳에 찍지 않는다');
          return 2;
        }
        const r = await d.glass.unlockLink(o.account ?? '', by);
        if (r.kind === 'REFUSED') return refuse(d, r.reason);
        if (r.kind === 'UNLOCK_LINK') d.print(`계정 주인에게 직접 전한다. ${new Date(r.expiresAt).toISOString()}까지 한 번 쓴다. 인증 앱 코드가 있어야 풀린다\n${r.link}`);
        return 0;
      }
      case 'invite': {
        const r = await d.glass.invite({ email: o.email ?? '', displayName: o.name ?? '' }, by);
        if (r.kind === 'REFUSED') return refuse(d, r.reason);
        d.print(`총괄 ${r.accountId}를 초대했다. 링크는 그 주소의 메일로 간다`);
        return 0;
      }
      default:
        d.print('status, unlock-link, invite 가운데 하나를 고른다(docs/runbooks/RB-44.md)');
        return 2;
    }
  } catch (e) {
    if (e instanceof BreakGlassInputError || (e instanceof Error && e.name === 'AdminAccountInputError')) {
      d.print(e.message);
      return 2;
    }
    throw e;
  }
}

function refuse(d: { print(line: string): void }, reason: keyof typeof REFUSED): number {
  d.print(REFUSED[reason]);
  return 1;
}

async function main(): Promise<void> {
  const url = process.env.PEAKET_DATABASE_URL;
  if (!url) throw new Error('PEAKET_DATABASE_URL이 없다');
  const database = createDatabase({ url, applicationName: 'identity-svc-break-glass', max: 2 });
  try {
    const glass = new AdminBreakGlass(new DrizzleAdminAccountStore(database, systemClock), {
      now: () => systemClock.now(),
      opsOrigin: process.env.PEAKET_OPS_CONSOLE_ORIGIN || 'https://console.peaket.example',
      unlockLinkTtlMs: adminAuthConfigFromEnv(process.env).unlockLinkTtlMs,
    });
    process.exitCode = await runBreakGlass(process.argv.slice(2), { glass, print: (line) => process.stdout.write(`${line}\n`), terminal: process.stdout.isTTY === true });
  } finally {
    await database.close();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e: unknown) => {
    process.stderr.write(`admin-break-glass 실패: ${e instanceof Error ? e.message : String(e)}\n`);
    process.exit(2);
  });
}
