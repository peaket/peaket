// 팬 조회(SCR-066, F-06-5) purchase 내부 HTTP. ops-svc만 부른다(내부 토큰).
// 계정 묶음의 주문 목록은 가린 예매자 값만 싣고, 원문은 unmask 한 경로에서만 준다.
// 응답은 모두 Cache-Control: no-store다. 없는 주문과 남의 주문은 같은 404다.
import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ContractBody, ContractRouteSchema, InternalTokenGuard, ProblemError, Roles } from '@peaket/platform';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { decodeCursor, maskName, maskPhone, UUID, type FanOrderQuery, type FanOrderReads } from '../domain/fan-orders.js';

export const FAN_ORDER_READS = Symbol.for('peaket.fan-read.order-reads');

const PAGE_LIMIT_MAX = 100;
const PAGE_LIMIT_DEFAULT = 20;

const UnmaskBody = z.object({ accountIds: z.array(z.string().uuid()).min(1).max(10), orderId: z.string().uuid() }).strict();

const notFound = () => new ProblemError({ type: 'not-found', status: 404, title: '찾을 수 없습니다' });
const badQuery = (title: string): never => {
  throw new ProblemError({ type: 'invalid-query', status: 400, title });
};

function accountIdsOf(raw: string | string[] | undefined): string[] {
  const values = (Array.isArray(raw) ? raw : (raw ?? '').split(',')).map((v) => v.trim()).filter((v) => v !== '');
  if (values.length === 0 || values.length > 10) badQuery('목록 조건이 올바르지 않습니다');
  if (values.some((v) => !UUID.test(v))) badQuery('목록 조건이 올바르지 않습니다');
  return [...new Set(values.map((v) => v.toLowerCase()))];
}

function limitOf(raw: string | string[] | undefined): number {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value === undefined || value === '') return PAGE_LIMIT_DEFAULT;
  if (!/^[0-9]+$/.test(value)) badQuery('목록 조건이 올바르지 않습니다');
  const n = Number(value);
  if (n < 1 || n > PAGE_LIMIT_MAX) badQuery(`limit은 1~${PAGE_LIMIT_MAX}입니다`);
  return n;
}

@Controller('internal/v1/fans')
@UseGuards(InternalTokenGuard)
export class InternalFanOrdersController {
  constructor(@Inject(FAN_ORDER_READS) private readonly orders: FanOrderReads) {}

  /** 예매번호(13자리)나 주문 ID로 계정을 찾는다. 404는 없는 주문 */
  @Get('by-number/:ref')
  @Roles(['public'])
  @ContractRouteSchema({ responses: { 200: z.object({ accountId: z.string() }) } })
  async byNumber(@Param('ref') ref: string, @Res({ passthrough: true }) reply: FastifyReply) {
    void reply.header('cache-control', 'no-store');
    const accountId = await this.orders.accountOf(ref);
    if (accountId === undefined) throw notFound();
    return { accountId };
  }

  /** 계정 묶음의 주문 목록. 가린 예매자 이름·전화번호만 싣는다 */
  @Get('orders')
  @Roles(['public'])
  @ContractRouteSchema({ responses: { 200: z.record(z.string(), z.unknown()) } })
  async list(@Query() q: Record<string, string | string[] | undefined>, @Res({ passthrough: true }) reply: FastifyReply) {
    void reply.header('cache-control', 'no-store');
    const accountIds = accountIdsOf(q.accountIds);
    const limit = limitOf(q.limit);
    const cursor = decodeCursor(Array.isArray(q.cursor) ? q.cursor[0] : q.cursor);
    if (cursor === undefined) badQuery('커서가 올바르지 않습니다');
    const page = await this.orders.list(accountIds, { before: cursor ?? null, limit } satisfies FanOrderQuery);
    return {
      items: page.items.map((o) => ({
        orderId: o.orderId,
        orderNo: o.bookingNo ?? o.orderId,
        reservationNo: o.bookingNo,
        kind: 'TICKET' as const,
        eventId: o.eventId,
        status: o.status,
        amount: o.amount,
        orderedAt: new Date(o.createdAtMs).toISOString(),
        buyerNameMasked: maskName(o.buyerName),
        buyerPhoneMasked: maskPhone(o.buyerPhone),
      })),
      nextCursor: page.nextCursor,
    };
  }

  /** 주문의 예매자 이름·전화번호 원문. ops-svc가 접속기록을 남긴 뒤 화면에 준다 */
  @Post('orders/unmask')
  @HttpCode(200)
  @Roles(['public'])
  @ContractRouteSchema({ body: UnmaskBody, responses: { 200: z.object({ name: z.string().nullable(), phone: z.string().nullable() }) } })
  async unmaskOrder(@ContractBody(UnmaskBody) body: z.output<typeof UnmaskBody>, @Res({ passthrough: true }) reply: FastifyReply) {
    void reply.header('cache-control', 'no-store');
    const found = await this.orders.find(body.orderId, body.accountIds);
    if (!found) throw notFound();
    return { name: found.buyerName, phone: found.buyerPhone };
  }
}
