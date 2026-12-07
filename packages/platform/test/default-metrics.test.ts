// 자원 누수 경보가 읽는 Node 기본 지표가 서비스 레지스트리에 있는지(OPS-140-S4-M3, F-01-11-s4).
// 정본: docs/observability.md §5 '자원 누수 의심 신호'(열린 FD·활성 핸들), 계획 docs/review/plans/F-01-11-s4.md §4.2(원천)·§5.4 M3.
// 규칙 deploy/platform/observability/alerts/ops-140.yaml이 이 이름을 읽으므로, 지표 라이브러리 판이 바뀌어 이름이 달라지면 여기서 잡는다.
import { describe, expect, test } from 'vitest';
import { PlatformMetrics } from '../src/index.js';

/** 긁기 글에서 이름이 정확히 name인 표본 줄(라벨 있음·없음) */
const sampleLines = (text: string, name: string) => text.split('\n').filter((l) => l === name || l.startsWith(`${name} `) || l.startsWith(`${name}{`));

describe('OPS-140-S4-M3 Node 기본 지표', () => {
  test('OPS-140-S4-M3 ① 서비스 레지스트리에 process_start_time_seconds와 nodejs_active_handles_total이 값과 함께 있다', async () => {
    const text = await new PlatformMetrics('m3-svc').registry.metrics();
    const start = sampleLines(text, 'process_start_time_seconds');
    expect(start).toHaveLength(1);
    // 시작 시각(초)은 지금보다 앞이고 하루 안이다
    const startSec = Number(start[0]!.slice(start[0]!.lastIndexOf(' ') + 1));
    expect(startSec).toBeLessThanOrEqual(Date.now() / 1000);
    expect(startSec).toBeGreaterThan(Date.now() / 1000 - 86_400);
    const handles = sampleLines(text, 'nodejs_active_handles_total');
    expect(handles).toHaveLength(1);
    expect(Number(handles[0]!.slice(handles[0]!.lastIndexOf(' ') + 1))).toBeGreaterThanOrEqual(0);
  });

  // skip-until: 날짜 없음(CI는 Linux라 늘 돈다) — 지표 라이브러리는 /proc/self/fd·/proc/self/limits로만 FD 수와 한도를 읽어 다른 OS에서는 내지 않는다 OPS-140-S4-M3
  test.skipIf(process.platform !== 'linux')('OPS-140-S4-M3 ② Linux에서는 process_open_fds와 process_max_fds가 있고 열린 수가 한도 아래다', async () => {
    const text = await new PlatformMetrics('m3-linux-svc').registry.metrics();
    const open = sampleLines(text, 'process_open_fds');
    const max = sampleLines(text, 'process_max_fds');
    expect(open).toHaveLength(1);
    expect(max).toHaveLength(1);
    const openN = Number(open[0]!.slice(open[0]!.lastIndexOf(' ') + 1));
    const maxN = Number(max[0]!.slice(max[0]!.lastIndexOf(' ') + 1));
    expect(openN).toBeGreaterThan(0);
    expect(maxN).toBeGreaterThan(openN);
  });
});
