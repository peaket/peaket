// O-T54 SW-13 상태 띠에 보일 값(계획 FIX-scanner-web-2026-12-23 §2 app/strip-view.ts). 정본: docs/design/d5 §8.3 상태 띠·§8.1 대리 승인, ADR-0521 결정 6.
// 모르는 값은 칸 자체가 없어야 한다(퍼블리싱 값으로 채우지 않는다).
import assert from 'node:assert/strict';
import { test } from 'node:test';

interface Staff {
  nickname?: string;
  role: 'gate_staff' | 'gate_lead';
  proxy: boolean;
  eventId: string;
  validFrom: string;
  validUntil: string;
}
interface View {
  placement?: { gateZone: string; mode: 'IN' | 'OUT'; version: number };
  queue: number;
  lastChangesAtMs?: number;
}
interface StripView {
  user?: { name: string };
  role?: { label: string; tone: 'lead' | 'staff' | 'proxy' };
  zone?: string;
  mode?: 'in' | 'out';
  network: { online: true } | { online: false; label: string };
  queue: number;
}
type Fn = (i: { view: View; staff: Staff | undefined; online: boolean; nowMs: number }) => StripView;
const MODULE = '../src/widgets/live-session/model/strip-view.ts';
async function strip(): Promise<Fn> {
  const m = (await import(MODULE).catch(() => ({}))) as { stripViewOf?: Fn };
  assert.equal(typeof m.stripViewOf, 'function', `${MODULE}의 stripViewOf가 없다`);
  return m.stripViewOf!;
}
const NOW = Date.parse('2026-12-23T09:00:00.000Z');
const staff = (over: Partial<Staff> = {}): Staff => ({ nickname: '바람', role: 'gate_lead', proxy: false, eventId: 'ev', validFrom: '2026-12-23T06:00:00.000Z', validUntil: '2026-12-23T13:00:00.000Z', ...over });
const placement = { gateZone: '북문', mode: 'OUT', version: 2 } as const;

test('O-T54 SW-13 ① 로그인한 사람의 닉네임·역할, 이 기기의 구역·모드, 실제 대기 수를 준다', async () => {
  const v = (await strip())({ view: { placement, queue: 3, lastChangesAtMs: NOW }, staff: staff(), online: true, nowMs: NOW });
  assert.equal(v.user?.name, '바람');
  assert.deepEqual(v.role, { label: '현장 책임자', tone: 'lead' });
  assert.match(v.zone ?? '', /^북문/);
  assert.equal(v.mode, 'out');
  assert.deepEqual(v.network, { online: true });
  assert.equal(v.queue, 3);
});

test('O-T54 SW-13 ② 일반 스태프와 대리 승인 세션의 역할 이름을 가른다', async () => {
  const f = await strip();
  const role = (s: Staff) => f({ view: { placement, queue: 0 }, staff: s, online: true, nowMs: NOW }).role;
  assert.deepEqual(role(staff({ role: 'gate_staff' })), { label: '현장 스태프', tone: 'staff' });
  assert.deepEqual(role(staff({ role: 'gate_staff', proxy: true })), { label: '현장 스태프 권한(대리)', tone: 'proxy' });
});

test('O-T54 SW-13 ③ 모르는 값(사람·닉네임·배치)은 칸을 두지 않는다', async () => {
  const f = await strip();
  const none = f({ view: { queue: 0 }, staff: undefined, online: true, nowMs: NOW });
  assert.deepEqual(['user', 'role', 'zone', 'mode'].filter((k) => k in none && none[k as keyof StripView] !== undefined), []);
  const nameless = f({ view: { queue: 0 }, staff: staff({ nickname: undefined }), online: true, nowMs: NOW });
  assert.equal(nameless.user, undefined);
  assert.equal(nameless.role?.label, '현장 책임자');
});

test("O-T54 SW-13 ④ 오프라인이면 마지막 변경분 뒤 지난 시간을 적고, 받은 적이 없으면 '오프라인'만 적는다", async () => {
  const f = await strip();
  assert.deepEqual(f({ view: { queue: 0, lastChangesAtMs: NOW - 180_000 }, staff: staff(), online: false, nowMs: NOW }).network, { online: false, label: '오프라인 · 마지막 변경분 3분 전' });
  assert.deepEqual(f({ view: { queue: 0 }, staff: staff(), online: false, nowMs: NOW }).network, { online: false, label: '오프라인' });
});
