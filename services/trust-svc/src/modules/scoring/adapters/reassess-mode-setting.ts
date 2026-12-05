// 재평가 모드의 설정 원천(F-04-21-consume, 계획 §3.4). 설정 저장소의 'PLATFORM:BOT_LEVEL:' 값에서 reassessMode를 읽는다.
// 값이 없거나 틀리면 SHADOW다. 후보마다 읽으므로 설정 판이 바뀌면 다음 후보부터 새 모드다.
import type { SettingsStore } from '@peaket/platform';
import { reassessModeOf } from '../domain/reassess.js';
import type { ReassessMode, ReassessModeSource } from '../domain/reassess-ports.js';

export const BOT_LEVEL_SETTING_KEY = 'PLATFORM:BOT_LEVEL:';

export class BotLevelReassessMode implements ReassessModeSource {
  constructor(private readonly settings: Pick<SettingsStore, 'get'>) {}

  mode(): ReassessMode {
    return reassessModeOf(this.settings.get(BOT_LEVEL_SETTING_KEY)?.value);
  }
}
