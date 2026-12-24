// 보내기 전에 그 알림톡 템플릿의 주소가 우리 팬 웹인지 본다(ADR-0553). 문자로 바뀌면 발송사가 이 주소를 문자에 붙인다.
// 승인된 템플릿은 글과 버튼을 고칠 수 없어 한 번 읽은 결과를 프로세스 안에 둔다. 읽지 못하면 던진다(부르는 쪽이 다시 시도한다).
import { isOwnLink } from '../domain/notice-links.js';
import type { SolapiTemplateTransport } from '../domain/template-submission.js';

export class TemplateLinkCheck {
  readonly #known = new Map<string, boolean>();

  constructor(private readonly o: { templates: Pick<SolapiTemplateTransport, 'get'>; publicOrigin: string }) {}

  async allOurs(templateId: string): Promise<boolean> {
    const known = this.#known.get(templateId);
    if (known !== undefined) return known;
    const template = await this.o.templates.get(templateId);
    if (template.status === 'DELETED') return false;
    const ours = (template.links ?? []).every((link) => isOwnLink(link, this.o.publicOrigin));
    this.#known.set(templateId, ours);
    return ours;
  }
}
