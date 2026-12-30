// 명령 9 '배경 작업 멈춤'의 판정(docs/features/control-tower.md §3, ADR-0445·0676). 서비스가 읽어 둔 control.settings에서 그 일의 값을 본다.
// 값이 {enabled:false}일 때만 멈춘다. 값이 없거나 만료됐거나 모양이 틀리거나 아직 읽지 못했으면 멈추지 않는다.
import type { SettingsStore } from './control.js';

export function isBackgroundWorkPaused(settings: Pick<SettingsStore, 'get'> | undefined, work: string): boolean {
  const value = settings?.get(`PLATFORM:FEATURE_FLAG:${work}`)?.value;
  return typeof value === 'object' && value !== null && (value as { enabled?: unknown }).enabled === false;
}
