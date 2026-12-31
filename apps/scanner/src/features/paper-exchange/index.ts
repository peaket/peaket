// 휴대폰을 못 쓰는 온라인 예매자에게 종이 표를 주는 기능(ADR-0708, docs/features/box-office.md §7.4)
export { type BookerInput, bookerInputErrorOf, PaperExchangeDesk, type PaperExchangeApi, type PaperExchangeView } from './model/paper-exchange-desk.ts';
export { exchangedPaperNotices, ticketStateOf } from './model/paper-exchange-text.ts';
