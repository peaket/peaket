// 명령 7(LOBBY_BANNER) 작성 카드의 승인 템플릿 원천(F-03-5 남은 위험 5, F-03-7 T25).
// 정본: openapi GET /v1/ops/notice-templates(status=APPROVED, limit≤100)와 NoticeTemplatePage(items: {templateId,title,texts,status}),
// docs/features/control-tower.md §3 명령 7('미리 승인한 문구 템플릿'), 계획 docs/review/plans/F-03-5.md §4·§5.
// 목록은 생성 클라이언트로만 읽는다(임의 URL 없음). 승인 여부·네 언어 검사는 서버가 정본이고, 화면은 목록과 표시만 만든다.
import type { NoticeTemplate } from '@peaket/api-client/model';
import { ensureConsoleApi } from '@/shared/api';

export type LobbyLang = 'ko' | 'en' | 'ja' | 'zh';
export const LOBBY_LANGS: readonly LobbyLang[] = ['ko', 'en', 'ja', 'zh'];

export interface LobbyTemplate {
  templateId: string;
  title: string;
  missingLanguages: LobbyLang[];
  hasAllLanguages: boolean;
}

export type LobbyTemplatesState =
  | { kind: 'loading' }
  | { kind: 'ready'; templates: LobbyTemplate[] }
  | { kind: 'failed' };

/** 목록이 비었거나 읽지 못했을 때의 안내(승인 없이는 명령 7을 낼 수 없다) */
export const NO_APPROVED_TEMPLATES = '승인된 템플릿이 없습니다. 공지 관리에서 먼저 승인하세요.';
/** 읽기 실패에만 덧붙이는 글 */
export const LOBBY_TEMPLATES_UNREADABLE = '목록을 읽지 못했습니다. 잠시 뒤 다시 읽어 주세요.';

type NoticeTemplateLike = Pick<NoticeTemplate, 'templateId' | 'title' | 'texts' | 'status'>;

/** 서버가 APPROVED로 걸러 주지만 화면도 한 번 더 거른다. 같은 ID는 첫 행만 쓴다 */
export function lobbyTemplatesOf(page: { items?: readonly NoticeTemplateLike[] } | null | undefined): LobbyTemplate[] {
  const seen = new Set<string>();
  const out: LobbyTemplate[] = [];
  for (const item of page?.items ?? []) {
    if (item.status !== 'APPROVED') continue;
    const templateId = item.templateId?.trim() ?? '';
    if (templateId === '' || seen.has(templateId)) continue;
    seen.add(templateId);
    const missingLanguages = LOBBY_LANGS.filter((lang) => (item.texts?.[lang] ?? '').trim() === '');
    out.push({
      templateId,
      title: item.title?.trim() || templateId,
      missingLanguages,
      hasAllLanguages: missingLanguages.length === 0,
    });
  }
  return out;
}

/** 선택지 글: 제목·ID·네 언어 존재를 한 줄에 보인다 */
export function lobbyTemplateLabel(template: LobbyTemplate): string {
  const langs = template.hasAllLanguages ? '네 언어 모두 있음' : `빠진 언어: ${template.missingLanguages.join('·')}`;
  return `${template.title} (${template.templateId}) · ${langs}`;
}

/** 승인된 템플릿만 읽는다. 실패·빈 목록은 화면이 같은 안내와 선택 불가로 보인다 */
export async function loadLobbyTemplates(): Promise<LobbyTemplatesState> {
  try {
    if (!ensureConsoleApi()) return { kind: 'failed' };
    const { listOpsNoticeTemplates } = await import('@peaket/api-client/endpoints/ops');
    const r = await listOpsNoticeTemplates({ status: 'APPROVED', limit: 100 });
    return { kind: 'ready', templates: lobbyTemplatesOf(r.data) };
  } catch {
    return { kind: 'failed' };
  }
}
