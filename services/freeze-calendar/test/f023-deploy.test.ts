// F-02-3 배포 자리 시험(docs/devops.md §8.2, D-T1·D-T3, OPS-320).
// 렌더 산출물이 실제 배포 정본(AppProject·NodePool)과 같은 이름을 보는지, 배포 경로 값이 먹는지 본다.
// 클러스터·Docker·AWS 없이 파일과 순수 함수만 쓴다.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  ARGOCD_WINDOWS_FILE,
  CALENDAR_FILE,
  KARPENTER_BUDGETS_FILE,
  RENDER_DIR,
  fsCalendarWriter,
  parseSchedule,
  renderCalendar,
  runCalendarOnce,
  type CalendarDeps,
} from '../src/calendar.js';
import { parseEnvName } from '../src/config.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..', '..');
const read = (rel: string) => readFileSync(join(REPO, ...rel.split('/')), 'utf8');

const E_LARGE = '0192f3a4-1111-7abc-8def-0123456789ab';
const OPENS = '2026-11-24T20:00:00+09:00';
const NOW = Date.parse('2026-11-24T09:00:00Z');
const SCHEDULE = JSON.stringify({
  revision: 7,
  generatedAt: '2026-11-24T08:55:00Z',
  onsales: [{ eventId: E_LARGE, opensAt: OPENS, scale: 'large' }],
});

/** YAML을 통째로 읽지 않고 kind 바로 뒤 metadata.name만 뽑는다(이름 대조용) */
function namesOf(text: string, kind: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(new RegExp(`kind: ${kind}[\\s\\S]*?metadata:\\n  name: ([a-z0-9-]+)`, 'g'))) out.push(m[1]!);
  return out;
}

const deps = (overrides: Partial<CalendarDeps> = {}): CalendarDeps => ({
  source: { read: async () => ({ text: SCHEDULE }) },
  writer: { write: async () => {} },
  now: () => NOW,
  ...overrides,
});

describe('F-02-3 배포 자리 — 렌더 산출물 연결', () => {
  it('F023-DEPLOY ① ArgoCD 창은 deploy/projects의 AppProject 아홉 모두에 걸리고 Karpenter 예산은 모든 NodePool에 nodes 0이다', () => {
    const render = renderCalendar(parseSchedule(SCHEDULE), NOW);
    const projects = namesOf(read('deploy/projects/appprojects.yaml'), 'AppProject');
    expect(projects).toHaveLength(9);
    expect(render.argocd.projects.map((p) => p.project).sort()).toEqual([...projects].sort());
    for (const project of render.argocd.projects) {
      expect(project.windows).toHaveLength(1);
      expect(project.windows[0]).toEqual({
        kind: 'deny',
        schedule: '30 9 24 11 *',
        duration: '150m',
        manualSync: true,
        applications: ['*'],
        namespaces: ['*'],
        clusters: ['*'],
      });
    }

    const pools = namesOf(read('deploy/platform/karpenter/nodepools.yaml'), 'NodePool');
    expect(pools).toHaveLength(4);
    // 렌더는 NodePool 이름을 옮겨 적지 않고 "모든 NodePool" 표시와 같은 예산 목록을 낸다.
    expect(render.karpenter.allNodePools).toBe(true);
    expect(render.karpenter.budgets).toEqual([{ schedule: '30 9 24 11 *', duration: '150m', nodes: '0' }]);
  });

  it('F023-DEPLOY ② 배포 경로 값을 주면 freeze.json과 rendered 산출물을 그 경로에 쓴다', async () => {
    const writes: string[] = [];
    const run = await runCalendarOnce(
      deps({
        calendarFile: '/var/lib/peaket/freeze.json',
        renderDir: '/var/lib/peaket/rendered',
        writer: { write: async (path) => void writes.push(path) },
      }),
    );
    expect(run.result).toBe('rendered');
    expect(writes).toEqual([
      '/var/lib/peaket/freeze.json',
      '/var/lib/peaket/rendered/argocd-windows.json',
      '/var/lib/peaket/rendered/karpenter-budgets.json',
    ]);
  });

  it('F023-DEPLOY ③ fsCalendarWriter는 절대 경로를 루트에 붙이지 않고 그대로 쓴다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'f023-deploy-'));
    try {
      const file = join(dir, 'nested', 'freeze.json');
      await fsCalendarWriter('/does/not/matter').write(file, '{"ok":true}\n');
      expect(readFileSync(file, 'utf8')).toBe('{"ok":true}\n');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('F023-DEPLOY ④ 배포 환경 이름은 local·ci·demo·staging·prod만 받고 모르는 값은 시작 전에 거절한다', () => {
    expect(parseEnvName({})).toBeUndefined();
    for (const name of ['local', 'ci', 'demo', 'staging', 'prod']) expect(parseEnvName({ PEAKET_ENV: name })).toBe(name);
    expect(() => parseEnvName({ PEAKET_ENV: 'production' })).toThrow();
    expect(() => parseEnvName({ PEAKET_ENV: '' })).not.toThrow();
  });

  it('F023-DEPLOY ⑤ README의 배포 경로는 코드 상수와 같다', () => {
    const readme = read('deploy/calendar/README.md');
    expect(readme).toContain(CALENDAR_FILE);
    expect(readme).toContain(ARGOCD_WINDOWS_FILE.replace('deploy/calendar/', ''));
    expect(readme).toContain(KARPENTER_BUDGETS_FILE.replace('deploy/calendar/', ''));
    expect(readme).toContain(RENDER_DIR.replace('deploy/calendar/', ''));
  });
});
