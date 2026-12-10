// 명령 7의 승인 템플릿 찾기(F-03-5 OPS-410, ADR-0424 결정 5). 공지 템플릿 저장소를 읽어 명령 모듈의 포트(LobbyBannerTemplates)를 채운다.
// 명령 모듈은 이 모듈을 가져오지 않는다. 이 어댑터가 명령 모듈의 타입만 가져오고 AppModule이 잇는다(StoreCancelledEventGuard와 같은 방향).
import type { ApprovedLobbyBanner, LobbyBannerTemplates } from '../../commands/index.js';
import { missingNoticeLanguages } from '../domain/notice-template.js';
import type { NoticeTemplateStore } from '../domain/ports.js';

export class StoreLobbyBannerTemplates implements LobbyBannerTemplates {
  constructor(private readonly store: NoticeTemplateStore) {}

  /** 승인됐고(APPROVED) 네 언어가 모두 있는 템플릿만 돌려준다. 검토 중·없는 템플릿은 undefined. 저장소를 읽지 못하면 던진다 */
  async approvedBanner(templateId: string): Promise<ApprovedLobbyBanner | undefined> {
    const t = await this.store.find(templateId);
    if (!t || t.status !== 'APPROVED' || missingNoticeLanguages(t.texts).length > 0) return undefined;
    return { templateId: t.templateId, version: t.version, text: t.texts.ko! };
  }
}
