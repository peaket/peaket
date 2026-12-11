// CI 가지 신호 수집기 시험(F-01-11-pipeline, OPS-140).
// 정본: docs/review/plans/F-01-11-pipeline.md §5, docs/observability.md §5 SEV3, 소유자 결정 B-1(2026-12-11).
// 실제 GitHub·Pushgateway를 부르지 않는다. 클라이언트를 가짜로 바꿔 가지 신호·밀기 본문·끝 코드만 본다.
import { describe, expect, test } from 'vitest';
import type { ExternalHttpClient, ExternalRequest } from '@peaket/platform';
import { ConfigError, exitCodeOf, parseConfig, renderMetrics, scan, signalOf, type Run } from '../src/jobs/ci-signal-scan.js';

const ENV = {
  PEAKET_PUSHGATEWAY_URL: 'http://prometheus-pushgateway.observability.svc:9091',
  PEAKET_CI_SIGNAL_TOKEN: 'tok-very-secret',
  PEAKET_GITHUB_REPOS: 'peaket/peaket',
  PEAKET_CI_BRANCHES: 'develop,main',
};

const run = (conclusion: string, updated: string, started = updated): Run => ({
  status: 'completed',
  conclusion,
  updated_at: updated,
  run_started_at: started,
});

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
}

interface Fake {
  calls: string[];
  pushed: Array<{ repo: string; body: string }>;
  github: ExternalHttpClient;
  pushgateway: ExternalHttpClient;
}

function fakes(o: { runs?: Record<string, Run[]>; branches?: string[]; branchesStatus?: number; githubStatus?: number; pushStatus?: number } = {}): Fake {
  const calls: string[] = [];
  const pushed: Array<{ repo: string; body: string }> = [];
  const github: ExternalHttpClient = {
    async request(r: ExternalRequest): Promise<Response> {
      if (String(r.path).endsWith('/branches')) {
        if (o.branchesStatus !== undefined && o.branchesStatus !== 200) return json({ message: 'boom' }, o.branchesStatus);
        return json((o.branches ?? []).map((name) => ({ name })));
      }
      if (o.githubStatus !== undefined && o.githubStatus !== 200) return json({ message: 'boom' }, o.githubStatus);
      const branch = String(r.query?.branch);
      calls.push(branch);
      return json({ workflow_runs: o.runs?.[branch] ?? [] });
    },
  };
  const pushgateway: ExternalHttpClient = {
    async request(r: ExternalRequest): Promise<Response> {
      if (o.pushStatus !== undefined && o.pushStatus !== 200) return new Response('', { status: o.pushStatus });
      pushed.push({ repo: String(r.params?.repo), body: String(r.body) });
      return new Response('', { status: 200 });
    },
  };
  return { calls, pushed, github, pushgateway };
}

describe('signalOf', () => {
  test('최근 실행이 성공이면 failing은 0이고 마지막 성공·실행 길이를 낸다', () => {
    const now = Date.parse('2026-12-12T00:20:00Z');
    const signal = signalOf('develop', [run('success', '2026-12-12T00:10:00Z', '2026-12-12T00:00:00Z')], now);
    expect(signal.failingSeconds).toBe(0);
    expect(signal.lastSuccessAt).toBe(Math.floor(Date.parse('2026-12-12T00:10:00Z') / 1000));
    expect(signal.lastDurationSeconds).toBe(600);
    expect(signal.conclusion).toBe('success');
  });

  test('실패가 이어지면 마지막 성공 뒤 첫 실패부터 지금까지를 센다', () => {
    const now = Date.parse('2026-12-12T01:00:00Z');
    const signal = signalOf(
      'develop',
      [run('failure', '2026-12-12T00:30:00Z'), run('failure', '2026-12-12T00:15:00Z'), run('success', '2026-12-12T00:00:00Z')],
      now,
    );
    expect(signal.failingSeconds).toBe(2700);
    expect(signal.lastSuccessAt).toBe(Math.floor(Date.parse('2026-12-12T00:00:00Z') / 1000));
  });

  test('성공 이력이 없으면 0·0이고 창 안의 가장 오래된 실패부터 센다', () => {
    const now = Date.parse('2026-12-12T01:00:00Z');
    const signal = signalOf('main', [run('failure', '2026-12-12T00:30:00Z'), run('failure', '2026-12-12T00:15:00Z')], now);
    expect(signal.failingSeconds).toBe(2700);
    expect(signal.lastSuccessAt).toBe(0);
  });

  test('완료 실행이 없으면 모두 0이고 길이도 없다', () => {
    const signal = signalOf('develop', [{ status: 'in_progress', conclusion: null, updated_at: '2026-12-12T00:00:00Z' }], Date.now());
    expect(signal).toMatchObject({ failingSeconds: 0, lastSuccessAt: 0, lastDurationSeconds: null, conclusion: null });
  });

  test('성공도 실패도 아닌 최근 실행(skipped)은 깨짐으로 세지 않는다', () => {
    const now = Date.parse('2026-12-12T01:00:00Z');
    const signal = signalOf('develop', [run('skipped', '2026-12-12T00:30:00Z')], now);
    expect(signal.failingSeconds).toBe(0);
  });
});

describe('renderMetrics', () => {
  test('가지·저장소 라벨과 수집기 신선도를 넣고 토큰은 넣지 않는다', () => {
    const body = renderMetrics(
      'peaket/peaket',
      [
        { branch: 'develop', failingSeconds: 1800, lastSuccessAt: 100, lastDurationSeconds: 60, conclusion: 'failure' },
        { branch: 'release/1.0.0', failingSeconds: 0, lastSuccessAt: 200, lastDurationSeconds: 30, conclusion: 'success' },
      ],
      1_000,
    );
    expect(body).toContain('ci_branch_failing_seconds{repo="peaket/peaket",branch="develop"} 1800');
    expect(body).toContain('ci_branch_last_success_timestamp_seconds{repo="peaket/peaket",branch="release/1.0.0"} 200');
    expect(body).toContain('ci_branch_last_run_duration_seconds{repo="peaket/peaket",branch="develop",conclusion="failure"} 60');
    expect(body).toContain('ci_signal_last_success_timestamp_seconds{repo="peaket/peaket"} 1000');
    expect(body).not.toContain('tok-very-secret');
  });

  test('라벨의 따옴표·역슬래시를 이스케이프한다', () => {
    const body = renderMetrics('peaket/peaket', [{ branch: 'a"b\\c', failingSeconds: 0, lastSuccessAt: 0, lastDurationSeconds: null, conclusion: null }], 0);
    expect(body).toContain('branch="a\\"b\\\\c"');
  });
});

describe('scan', () => {
  test('저장소마다 가지 신호를 모아 한 번 밀고 릴리스 가지만 더 고른다', async () => {
    const f = fakes({
      branches: ['develop', 'main', 'release/1.0.0', 'feature/x'],
      runs: {
        develop: [run('failure', '2026-12-12T00:30:00Z')],
        main: [run('success', '2026-12-12T00:10:00Z', '2026-12-12T00:00:00Z')],
        'release/1.0.0': [run('success', '2026-12-12T00:05:00Z', '2026-12-12T00:00:00Z')],
      },
    });
    await scan({ env: ENV, now: () => Date.parse('2026-12-12T01:00:00Z'), github: f.github, pushgateway: f.pushgateway });
    expect(f.calls).toEqual(expect.arrayContaining(['develop', 'main', 'release/1.0.0']));
    expect(f.calls).not.toContain('feature/x');
    expect(f.pushed).toHaveLength(1);
    expect(f.pushed[0]?.repo).toBe('peaket/peaket');
    expect(f.pushed[0]?.body).toContain('branch="develop"');
    expect(f.pushed[0]?.body).toContain('ci_signal_last_success_timestamp_seconds{repo="peaket/peaket"}');
  });

  test('GitHub 실행 목록이 실패하면 밀지 않고 그대로 올린다', async () => {
    const f = fakes({ githubStatus: 502 });
    await expect(scan({ env: ENV, now: () => 0, github: f.github, pushgateway: f.pushgateway })).rejects.toThrow('GitHub 실행 목록 502');
    expect(f.pushed).toHaveLength(0);
  });

  test('GitHub 가지 목록이 실패해도 밀지 않고 그대로 올린다', async () => {
    const f = fakes({ branchesStatus: 502 });
    await expect(scan({ env: ENV, now: () => 0, github: f.github, pushgateway: f.pushgateway })).rejects.toThrow('GitHub 가지 목록 502');
    expect(f.pushed).toHaveLength(0);
  });

  test('Pushgateway가 실패하면 그대로 올린다', async () => {
    const f = fakes({ pushStatus: 500, runs: { develop: [], main: [] } });
    await expect(scan({ env: ENV, now: () => 0, github: f.github, pushgateway: f.pushgateway })).rejects.toThrow('Pushgateway 500');
  });
});

describe('설정·끝 코드', () => {
  test('필수 환경이 없거나 꼴이 틀리면 ConfigError다', () => {
    expect(() => parseConfig({ ...ENV, PEAKET_PUSHGATEWAY_URL: '' })).toThrow(ConfigError);
    expect(() => parseConfig({ ...ENV, PEAKET_PUSHGATEWAY_URL: 'not-a-url' })).toThrow(ConfigError);
    expect(() => parseConfig({ ...ENV, PEAKET_PUSHGATEWAY_URL: 'http://p:9091/path' })).toThrow(ConfigError);
    expect(() => parseConfig({ ...ENV, PEAKET_CI_SIGNAL_TOKEN: '' })).toThrow(ConfigError);
    expect(() => parseConfig({ ...ENV, PEAKET_GITHUB_REPOS: 'peaket' })).toThrow(ConfigError);
    expect(() => parseConfig({ ...ENV, PEAKET_CI_BRANCHES: '../main' })).toThrow(ConfigError);
  });

  test('ConfigError는 2, 그 밖은 1이다', () => {
    expect(exitCodeOf(new ConfigError('x'))).toBe(2);
    expect(exitCodeOf(new Error('x'))).toBe(1);
  });

  test('기본값은 peaket/peaket·develop,main·release/다', () => {
    const parsed = parseConfig({ PEAKET_PUSHGATEWAY_URL: 'http://p:9091', PEAKET_CI_SIGNAL_TOKEN: 't' });
    expect(parsed.repos).toEqual(['peaket/peaket']);
    expect(parsed.branches).toEqual(['develop', 'main']);
    expect(parsed.releasePrefixes).toEqual(['release/']);
  });
});
