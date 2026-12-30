// 종이 표 접수 모듈의 공개 면(ADR-0691)
export { PaperTicketsModule } from './paper-tickets.module.js';
export { HttpBoxOfficeClaims, UnavailableBoxOfficeClaims } from './adapters/http-box-office-claims.js';
export type { BoxOfficeClaims, PaperTicket, PaperTicketCompensation } from './domain/paper-ticket.js';
