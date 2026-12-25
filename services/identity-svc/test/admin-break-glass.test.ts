// 총괄이 모두 잠겼거나 한 명도 없을 때의 비상 길(ADR-0571 결정 4, docs/security/auth-controls.md §3.2, docs/runbooks/RB-44.md).
import { createHash } from 'node:crypto';
import { fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { runBreakGlass } from '../src/admin-break-glass.js';
import { MemoryAdminAccountStore } from '../src/modules/admin/adapters/memory-admin-account-store.js';
import { MemoryAdminMailer } from '../src/modules/admin/adapters/memory-admin-mailer.js';
import { AdminBreakGlass } from '../src/modules/admin/application/break-glass.js';
import { DispatchAdminNotices } from '../src/modules/admin/application/dispatch-admin-notices.js';
import { DEFAULT_ADMIN_AUTH_CONFIG } from '../src/modules/admin/domain/auth-config.js';

const A = '0190f3a1-7c2e-7a00-8000-00000000f001';
const B = '0190f3a1-7c2e-7a00-8000-00000000f002';
const OPR = '0190f3a1-7c2e-7a00-8000-00000000f003';
const BY = ['--incident', 'INC-2026-12-25', '--by', 'hana', '--approved-by', 'minji'];
const ORIGINS = { partner: 'https://partner.peaket.example', ops: 'https://console.peaket.example' };

function harness(commanders: string[] = [A, B]) {
  const clock = fakeClock({ now: Date.parse('2026-12-25T01:00:00Z') });
  const store = new MemoryAdminAccountStore();
  commanders.forEach((id, i) => store.create({ id, role: 'commander', email: `cmd${i}@peaket.example`, status: 'ACTIVE', now: clock.now() }));
  store.create({ id: OPR, role: 'operator', email: 'opr@peaket.example', status: 'ACTIVE', now: clock.now() });
  const lock = (id: string, lockKind: 'TIMED' | 'PROTECT') => store.updateLoginState(id, clock.now(), (cur) => ({ next: { ...cur, lockKind, lockReason: 'FAILED_ATTEMPTS', lockedUntil: null, lockedAt: clock.now() }, notices: [] }));
  const glass = new AdminBreakGlass(store, { now: () => clock.now(), opsOrigin: ORIGINS.ops, unlockLinkTtlMs: DEFAULT_ADMIN_AUTH_CONFIG.unlockLinkTtlMs });
  const out: string[] = [];
  const run = (argv: string[], terminal = true) => {
    out.length = 0;
    return runBreakGlass(argv, { glass, print: (l) => void out.push(l), terminal });
  };
  const mailer = new MemoryAdminMailer();
  const dispatch = new DispatchAdminNotices(store, mailer, ORIGINS, DEFAULT_ADMIN_AUTH_CONFIG, clock);
  return { clock, store, lock, run, out, mailer, dispatch };
}

describe('총괄이 모두 잠겼을 때', () => {
  test('AC-T12 ① 쓸 수 있는 총괄이 한 명이라도 있으면 거절하고 아무것도 바꾸지 않는다', async () => {
    const t = harness();
    await t.lock(A, 'TIMED');
    expect(await t.run(['unlock-link', '--account', A, ...BY])).toBe(1);
    expect(await t.run(['invite', '--email', 'new@peaket.example', '--name', '새 총괄', ...BY])).toBe(1);
    expect(t.store.unlockLinks(A)).toHaveLength(0);
    expect(await t.run(['status'])).toBe(0);
    expect(t.out).toEqual([`${A} ACTIVE 잠금=TIMED 쓸 수 없다`, `${B} ACTIVE 잠금=NONE 쓸 수 있다`]);
  });

  test('AC-T12 ② 모두 잠기면 해제 링크를 만들고, 링크는 해시만 저장하며 잠금은 인증 앱 코드로 풀 때까지 그대로다 [ASVS v5.0.0-6.4.4]', async () => {
    const t = harness();
    await t.lock(A, 'TIMED');
    await t.lock(B, 'PROTECT');
    expect(await t.run(['unlock-link', '--account', A, ...BY])).toBe(0);
    const token = /https:\/\/console\.peaket\.example\/unlock#token=([A-Za-z0-9_-]{43})$/.exec(t.out.join('\n'))![1]!;
    const [link] = t.store.unlockLinks(A);
    expect(link!.tokenHash).toEqual(createHash('sha256').update(token).digest('hex'));
    expect(link!.expiresAt).toBe(t.clock.now() + 30 * 60_000);
    expect(t.store.peek(A)!.lockKind).toBe('TIMED');
    // 같은 기록으로 두 번 만들지 않는다. 보호 잠금은 링크로 풀지 못한다
    expect(await t.run(['unlock-link', '--account', A, ...BY])).toBe(1);
    expect(await t.run(['unlock-link', '--account', B, '--incident', 'INC-2', '--by', 'hana', '--approved-by', 'minji'])).toBe(1);
    // 총괄이 아닌 계정은 잠겨 있어도 이 길로 풀지 않는다
    await t.lock(OPR, 'TIMED');
    expect(await t.run(['unlock-link', '--account', OPR, '--incident', 'INC-3', '--by', 'hana', '--approved-by', 'minji'])).toBe(1);
  });

  test('AC-T12 ③ 모두 보호 잠금이거나 총괄이 없으면 새 총괄을 초대하고, 링크는 화면에 찍지 않고 그 메일로만 간다', async () => {
    for (const t of [harness(), harness([])]) {
      if (t.store.peek(A)) for (const id of [A, B]) await t.lock(id, 'PROTECT');
      expect(await t.run(['invite', '--email', ' New@Peaket.example ', '--name', '새 총괄', ...BY])).toBe(0);
      expect(t.out.join('\n')).not.toMatch(/token=|https:/);
      await t.dispatch.run();
      const mail = t.mailer.sent.find((m) => m.kind === 'INVITATION')!;
      expect(mail.to).toBe('new@peaket.example');
      expect(mail.link).toMatch(/^https:\/\/console\.peaket\.example\/invite#token=/);
      expect(await t.run(['invite', '--email', 'x@peaket.example', '--name', '또', ...BY])).toBe(1);
    }
  });

  test('AC-T12 ④ 혼자서는 하지 못하고, 기록할 값이 없거나 터미널이 아니면 멈춘다', async () => {
    const t = harness();
    for (const id of [A, B]) await t.lock(id, 'TIMED');
    const bad = [
      ['--incident', 'INC-1', '--by', 'hana', '--approved-by', 'Hana'],
      ['--incident', 'INC-1', '--by', 'hana'],
      ['--by', 'hana', '--approved-by', 'minji'],
      ['--incident', 'INC 1;', '--by', 'hana', '--approved-by', 'minji'],
    ];
    for (const by of bad) expect(await t.run(['unlock-link', '--account', A, ...by]), by.join(' ')).toBe(2);
    expect(await t.run(['unlock-link', '--account', A, ...BY], false)).toBe(2);
    expect(await t.run(['invite', '--email', '메일아님', '--name', '이름', ...BY])).toBe(2);
    expect(await t.run(['--모름'])).toBe(2);
    expect(await t.run([])).toBe(2);
    expect(t.store.unlockLinks(A)).toHaveLength(0);
  });
});
