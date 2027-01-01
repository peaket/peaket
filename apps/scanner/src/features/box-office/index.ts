// 매표소에서 남은 좌석을 파는 기능(ADR-0648, docs/features/box-office.md)
export { BoxOfficeDesk, type BoxOfficeApi, type DeskNotice, type DeskView } from './model/box-office-desk.ts';
export { PrintDialog, type PrintDialogProps } from './ui/PrintDialog.tsx';
export { BLOCKER_TEXT, cancelReasonsOf, OFFICE_STATUS, paperTicketNotices, REISSUE_REASONS, restrictedViewNotice, saleStatusOf, seatNamesOf, tiersOf, type Tone, won } from './model/box-office-text.ts';
