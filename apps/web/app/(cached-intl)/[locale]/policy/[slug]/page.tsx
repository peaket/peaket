// scripts/locale-routes.mjs가 만든 파일이다. 손으로 고치지 않는다.
import { generateMetadata as base } from '../../../../(cached)/policy/[slug]/page';
import { localizedMetadata } from '@/shared/i18n/metadata';

export { default } from '../../../../(cached)/policy/[slug]/page';
export const generateMetadata = localizedMetadata('/policy/[slug]', base);
