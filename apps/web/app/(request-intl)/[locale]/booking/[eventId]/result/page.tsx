// scripts/locale-routes.mjs가 만든 파일이다. 손으로 고치지 않는다.
import { metadata as base } from '../../../../../(request)/booking/[eventId]/result/page';
import { localizedMetadata } from '@/shared/i18n/metadata';

export { default } from '../../../../../(request)/booking/[eventId]/result/page';
export const generateMetadata = localizedMetadata('/booking/[eventId]/result', base);
export const instant = false;
