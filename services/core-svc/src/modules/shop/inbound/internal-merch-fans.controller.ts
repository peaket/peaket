// 받는 층: core-svc 굿즈 주문의 내부 읽기(F-06-5, ADR-0396 결정 5). ops-svc와 core support만 부른다(내부 토큰).
// 주문번호→계정·최소 표시와 계정 묶음의 목록을 주고, 원문 개인정보(이름·전화·주소)는 싣지 않는다.
// 없는 주문·남의 주문·모양이 틀린 주문번호는 모두 같은 404다.
import { Controller, Get, Param, Query, Res, UseGuards } from '@nestjs/common';
import { ContractRouteSchema, InternalTokenGuard, ProblemError, Roles } from '@peaket/platform';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { MerchFansRead } from '../application/merch-fans-read.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAGE_LIMIT_MAX = 100;
const PAGE_LIMIT_DEFAULT = 20;
const MAX_ACCOUNTS = 10;

const MerchFanOrder = z.object({
  orderId: z.string().uuid(),
  orderNumber: z.string(),
  fulfillment: z.string(),
  status: z.string(),
  amount: z.number().int(),
  orderedAt: z.string(),
  itemCount: z.number().int().nonnegative(),
  title: z.string(),
});

const MerchFanOrderPage = z.object({ items: z.array(MerchFanOrder), nextCursor: z.string().nullable() });

const notFound = () => new ProblemError({ type: 'not-found', status: 404, title: '찾을 수 없습니다' });
const badQuery = (title: string): never => {
  throw new ProblemError({ type: 'invalid-query', status: 400, title });
};

// accountIds는 쉼표로 이은 글자 하나 또는 반복된 질의 값으로 온다. 1~10개만 받고,
// 소문자로 맞춘 뒤 중복을 지운다(같은 계정을 두 번 세지 않는다).
function accountIdsOf(raw: string | string[] | undefined): string[] {
  const values = (Array.isArray(raw) ? raw : (raw ?? '').split(',')).map((v) => v.trim()).filter((v) => v !== '');
  if (values.length === 0 || values.length > MAX_ACCOUNTS) badQuery('목록 조건이 올바르지 않습니다');
  if (values.some((v) => !UUID.test(v))) badQuery('목록 조건이 올바르지 않습니다');
  return [...new Set(values.map((v) => v.toLowerCase()))];
}

// limit을 안 주면 20건이다. 숫자가 아니거나 1~100 밖이면 400으로 거절한다.
function limitOf(raw: string | string[] | undefined): number {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value === undefined || value === '') return PAGE_LIMIT_DEFAULT;
  if (!/^[0-9]+$/.test(value)) badQuery('목록 조건이 올바르지 않습니다');
  const n = Number(value);
  if (n < 1 || n > PAGE_LIMIT_MAX) badQuery(`limit은 1~${PAGE_LIMIT_MAX}입니다`);
  return n;
}

// 커서는 `주문시각ms|주문ID` 글자다. 같은 시각의 주문이 페이지 경계에서 겹치지 않게 ID를 함께 담는다.
function cursorOf(raw: string | string[] | undefined): { orderedAtMs: number; orderId: string } | undefined {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value === undefined || value === '') return undefined;
  const at = value.indexOf('|');
  if (at <= 0) badQuery('커서가 올바르지 않습니다');
  const orderedAtMs = Number(value.slice(0, at));
  const orderId = value.slice(at + 1);
  if (!Number.isSafeInteger(orderedAtMs) || orderedAtMs < 0 || !UUID.test(orderId)) badQuery('커서가 올바르지 않습니다');
  return { orderedAtMs, orderId: orderId.toLowerCase() };
}

@Controller('internal/v1/fans')
@UseGuards(InternalTokenGuard)
export class InternalMerchFansController {
  constructor(private readonly read: MerchFansRead) {}

  /** 주문번호(또는 주문 ID)로 계정과 최소 표시. accountId를 주면 그 계정의 주문일 때만 답한다 */
  @Get('by-number/:orderNumber')
  @Roles(['public'])
  @ContractRouteSchema({ responses: { 200: MerchFanOrder.extend({ accountId: z.string().uuid() }) } })
  async byNumber(
    @Param('orderNumber') orderNumber: string,
    @Query('accountId') accountId: string | undefined,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    void reply.header('cache-control', 'no-store');
    const ref = orderNumber.trim();
    if (ref.length === 0 || ref.length > 64) notFound();
    if (accountId !== undefined && !UUID.test(accountId)) badQuery('계정 조건이 올바르지 않습니다');
    const found = await this.read.byNumber(ref, accountId);
    if (!found) throw notFound();
    return { accountId: found.accountId, ...found.order };
  }

  /** 계정 묶음의 굿즈 주문 목록(모든 상태, 최근 순). 커서는 `주문시각ms|주문ID`다 */
  @Get('orders')
  @Roles(['public'])
  @ContractRouteSchema({ responses: { 200: MerchFanOrderPage } })
  async list(@Query() q: Record<string, string | string[] | undefined>, @Res({ passthrough: true }) reply: FastifyReply) {
    void reply.header('cache-control', 'no-store');
    const accountIds = accountIdsOf(q.accountIds);
    const limit = limitOf(q.limit);
    const after = cursorOf(q.cursor);
    return this.read.list(accountIds, limit, after);
  }
}
