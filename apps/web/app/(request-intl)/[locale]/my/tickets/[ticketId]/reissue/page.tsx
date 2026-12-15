// scripts/locale-routes.mjs가 만든 파일이다. 손으로 고치지 않는다.
import { metadata as base } from '../../../../../../(request)/my/tickets/[ticketId]/reissue/page';
import { localizedMetadata } from '@/shared/i18n/metadata';

export { default } from '../../../../../../(request)/my/tickets/[ticketId]/reissue/page';
export const generateMetadata = localizedMetadata('/my/tickets/[ticketId]/reissue', base);
