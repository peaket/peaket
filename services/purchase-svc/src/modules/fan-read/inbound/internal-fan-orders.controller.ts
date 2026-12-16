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

/**
 * accountIds 질의 값을 계정 ID 목록으로 바꾼다.
 * 쉼표로 이은 글과 반복 질의 값을 모두 받는다. 10개 상한은 한 번에 훑는 계정 묶음 수를 제한한다(DB IN 목록이 커지지 않게).
 * 소문자로 맞춰 같은 계정이 두 번 들어가지 않게 한다.
 */
function accountIdsOf(raw: string | string[] | undefined): string[] {
  const values = (Array.isArray(raw) ? raw : (raw ?? '').split(',')).map((v) => v.trim()).filter((v) => v !== '');
  if (values.length === 0 || values.length > 10) badQuery('목록 조건이 올바르지 않습니다');
  if (values.some((v) => !UUID.test(v))) badQuery('목록 조건이 올바르지 않습니다');
  return [...new Set(values.map((v) => v.toLowerCase()))];
}

/** 목록 limit. 숫자 글만 받고 1~100 밖이면 자르지 않고 400으로 거절한다(한 번에 읽는 양이 커지지 않게). 없으면 20이다 */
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

  /** 계정 묶음의 주문 목록. 가린 예매자 이름·전화번호만 싣는다. 커서 앞의 행만 주므로 조회 중 새 주문이 끼어들지 않는다 */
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

  /**
   * 주문의 예매자 이름·전화번호 원문. ops-svc가 접속기록을 남긴 뒤 화면에 준다.
   * 본문에 계정 묶음이 필요해 GET이 아니라 POST다(계정 ID를 URL·접속기록 질의에 남기지 않는다).
   * 팬 조회에서 원문이 나가는 길은 여기 하나뿐이라, 가린 값만 주는 목록과 권한·기록을 나눠 둔다.
   */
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
