// 예매자 명단 내부 HTTP 모듈(A2-03). purchase DB의 결제 완료 주문·SOLD 좌석만 읽는다.
// 내부 토큰(PEAKET_INTERNAL_TOKEN)으로 안쪽 호출만 받는다.
// register로 여는 이유: DB와 좌석 이름 읽기를 시작 파일이 골라 넘겨야 하기 때문이다. labels를 넘기면 좌석 이름을 붙이고, 없으면 좌석 ID로 답한다.
import { type DynamicModule, Module } from '@nestjs/common';
import { type Database, INTERNAL_TOKEN, InternalTokenGuard } from '@peaket/platform';
import { DrizzleAttendeeReader } from './adapters/db/drizzle-attendee-reader.js';
import { ATTENDEE_READER, AttendeeExportController } from './inbound/attendee-export.controller.js';

@Module({})
export class AttendeeExportModule {
  /** DB와(있으면) 좌석 이름 읽기를 묶어 모듈을 연다 */
  static register(o: { database: Database; labels?: { resolve(eventId: string, seatIds: readonly string[]): Promise<readonly (string | undefined)[]> } }): DynamicModule {
    return {
      module: AttendeeExportModule,
      controllers: [AttendeeExportController],
      providers: [
        { provide: ATTENDEE_READER, useValue: new DrizzleAttendeeReader(o.database, o.labels) },
        { provide: INTERNAL_TOKEN, useValue: process.env.PEAKET_INTERNAL_TOKEN },
        InternalTokenGuard,
      ],
    };
  }
}
