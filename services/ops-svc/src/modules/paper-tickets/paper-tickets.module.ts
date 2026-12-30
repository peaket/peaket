// 종이 표 접수 모듈(ADR-0691). 클라이언트·건 처리기·감사 체인·재인증 검증기는 AppModule이 넘긴다.
import { type DynamicModule, Module } from '@nestjs/common';
import { PaperTicketDesk, type PaperTicketDeskDeps } from './application/paper-ticket-desk.js';
import { PaperTicketCompensationsController, PaperTicketsController } from './inbound/paper-tickets.controller.js';

@Module({})
export class PaperTicketsModule {
  static register(deps: PaperTicketDeskDeps): DynamicModule {
    return {
      module: PaperTicketsModule,
      controllers: [PaperTicketsController, PaperTicketCompensationsController],
      providers: [{ provide: PaperTicketDesk, useValue: new PaperTicketDesk(deps) }],
    };
  }
}
