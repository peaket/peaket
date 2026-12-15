// scripts/locale-routes.mjs가 만든 파일이다. 손으로 고치지 않는다.
import { metadata as base } from '../../../../(request)/login/link/page';
import { localizedMetadata } from '@/shared/i18n/metadata';

export { default } from '../../../../(request)/login/link/page';
export const generateMetadata = localizedMetadata('/login/link', base);
