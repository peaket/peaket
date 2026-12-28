// SCR-037 ?state= 미리보기 보드의 값. 목업(model/fixtures)은 이 파일에만 있고, 실제 경로(model/gate-view)와
// client 묶음(ui/use-live-ops → gate-view)에는 싣지 않는다. 화면 모양은 양쪽이 같은 OpsView를 쓴다.
import { FLAG_BADGE, REJECT_REASONS, opsData, placements, zoneSummary, type OpsMode } from './fixtures';
import type { OpsDeviceView, OpsView } from './ops-view';

export function previewOpsViewOf(mode: OpsMode, noFlag: boolean): OpsView {
  const data = opsData(mode, noFlag);
  const closed = mode === 'closed';
  const pre = mode === 'pre';
  const readyCount = data.devices.filter((d) => d.login !== null).length;
  const unreported = data.devices.length - readyCount;
  const placementOf = (device: string) => placements.find((p) => p.device === device);
  const devices: OpsDeviceView[] = data.devices.map((d) => {
    const p = placementOf(d.device);
    return {
      key: d.device,
      device: d.device,
      zone: p?.zone ?? null,
      mode: p?.mode ?? null,
      ready: d.login === null ? null : true,
      login: d.login ?? '—',
      loginMissing: d.login === null,
      serial: d.serial,
      lastSync: d.sync,
      syncAge: d.ago ? d.ago.replace(/^\s*·\s*/, '') : null,
      syncLate: d.warn === true,
      pendingUploads: d.queue,
      pendingBold: d.queueBold === true,
      badge: d.badge,
      label: d.label,
      warn: d.warn === true,
    };
  });

  return {
    mode,
    time: {
      entryOpens: '16:30 KST',
      now: data.now,
      startsAt: '18:00 KST',
      entryCloses: closed ? '23:12 KST' : '22:00 KST',
      closed,
    },
    tiles: data.tiles,
    readiness: {
      readyCount,
      deviceCount: data.devices.length,
      spareCount: 0,
      pre,
      doneAt: pre ? null : '16:00 KST 점검 완료',
      interactive: true,
    },
    placements: placements.map((p) => ({ key: p.device, device: p.device, zone: p.zone, mode: p.mode })),
    devices,
    hasLoginColumn: true,
    devicesSub: '스태프 근무 10/25(일) 13:30 KST부터',
    zones: data.zones.map((z) => ({ zone: z.zone, count: z.count, meta: z.meta, bar: z.bar, now: z.now, text: z.text })),
    rejects: REJECT_REASONS.map((r, i) => ({ key: r.reason, reason: r.reason, verdict: r.verdict, count: data.rejects[i] ?? '정보 없음' })),
    flags: data.flags.map((f) => ({ key: `${f.seat}-${f.at}`, seat: f.seat, kind: f.kind, at: f.at, result: f.result, badge: FLAG_BADGE[f.result] })),
    flagsSub: `10초 [가정]마다 갱신 · ${data.flagAt}`,
    close: { openFlags: data.close[0], overrides: data.close[1], booths: data.close[2], unreported: `${unreported}대` },
    syncAlerts:
      mode === 'live'
        ? data.devices
            .filter((d) => d.warn === true)
            .map((d) => `${d.device} 동기화 ${(d.ago ?? '').replace(/^\s*·\s*/, '').replace(/\s*전$/, '')} 넘음(2분 넘으면 경보) · 마지막 동기화 ${d.sync} · 업로드 대기 ${d.queue}`)
        : [],
    sourceNotes: {},
    editPlacements: true,
    reentryAllowed: false,
    zoneSummary,
    gateZones: zoneSummary.map((z) => z.zone),
    stale: false,
  };
}
