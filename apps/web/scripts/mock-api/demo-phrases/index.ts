// 시연 목록(demo-catalog.mjs 등)의 공연·공연장·굿즈·알림 글을 세 언어로 옮긴 것. 시연에서만 쓴다(next.config.ts의 PEAKET_DEMO_CONTENT).
import type { Phrases } from '@/shared/i18n/phrase';

const loaders: Record<'en' | 'ja' | 'zh', () => Promise<{ default: Phrases }>> = {
  en: () => import('./en.json', { with: { type: 'json' } }),
  ja: () => import('./ja.json', { with: { type: 'json' } }),
  zh: () => import('./zh.json', { with: { type: 'json' } }),
};

export const loadContentPhrases = async (locale: 'en' | 'ja' | 'zh'): Promise<Phrases> => (await loaders[locale]()).default;
