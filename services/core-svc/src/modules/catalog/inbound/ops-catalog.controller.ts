// 받는 층: 관제 아티스트·공연장 찾기/만들기(openapi listOpsArtists·createOpsArtist·listOpsPlaces·createOpsPlace, LCH-080 잔여)와
// 다른 이름·공연장 고치기(putOpsArtistAliases·putOpsPlaceAliases·putOpsProductionAliases·updateOpsPlace, F-07-3).
// 찾기는 viewer 이상과 CS 두 역할, 쓰기는 operator·commander다(authz-matrix §4.1). 응답은 no-store이고 계좌·연락처를 싣지 않는다.
import { Controller, Get, Header, HttpCode, Patch, Post, Put, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  CreateOpsArtistBody,
  CreateOpsPlaceBody,
  ListOpsArtistsQueryParams,
  ListOpsPlacesQueryParams,
  PutOpsArtistAliasesBody,
  PutOpsPlaceAliasesBody,
  PutOpsProductionAliasesBody,
  UpdateOpsPlaceBody,
} from '@peaket/contracts/openapi/ops';
import { ContractBody, ContractParams, ContractQuery, ContractRouteSchema, CurrentPrincipal, type Principal, Roles } from '@peaket/platform';
import { z } from 'zod';
import { OpsCatalog } from '../application/ops-catalog.js';

const Artist = z.object({ artistId: z.string(), name: z.string(), version: z.number().int(), aliases: z.array(z.string()) }).strict();
const ArtistPage = z.object({ items: z.array(Artist), nextCursor: z.string().nullable() }).strict();
const Place = z.object({ placeId: z.string(), name: z.string(), address: z.string(), region: z.string(), status: z.enum(['ACTIVE', 'CLOSED']), version: z.number().int(), aliases: z.array(z.string()) }).strict();
const PlacePage = z.object({ items: z.array(Place), nextCursor: z.string().nullable() }).strict();
const ArtistCreated = z.object({ artistId: z.string() }).strict();
const PlaceCreated = z.object({ placeId: z.string() }).strict();
/** 다른 이름·공연장 고침 응답. 계약은 200 '고침'만 두고 본문 모양을 정하지 않아 판만 싣는다. */
const Written = z.object({ version: z.number().int() }).strict();
const ArtistAliasParams = z.object({ artistId: z.string() }).strict();
const PlaceParams = z.object({ placeId: z.string() }).strict();
const ProductionAliasParams = z.object({ productionId: z.string() }).strict();
// If-Match는 ETag(`"3"`) 글자다. 없으면 undefined로 넘겨 유스케이스가 428로 답하게 한다.
const ifMatchOf = (request: FastifyRequest): string | undefined => (typeof request.headers['if-match'] === 'string' ? request.headers['if-match'] : undefined);

const READ_ROLES = ['viewer', 'operator', 'commander', 'cs_agent', 'cs_lead'] as const;
const WRITE_ROLES = ['operator', 'commander'] as const;

@Controller('v1/ops/artists')
export class OpsArtistController {
  constructor(private readonly catalog: OpsCatalog) {}

  @Get()
  @Header('cache-control', 'no-store')
  @ContractRouteSchema({ responses: { 200: ArtistPage } })
  @Roles([...READ_ROLES])
  async list(@ContractQuery(ListOpsArtistsQueryParams) q: z.output<typeof ListOpsArtistsQueryParams>) {
    return this.catalog.listArtists(q);
  }

  @Post()
  @HttpCode(201)
  @ContractRouteSchema({ responses: { 201: ArtistCreated } })
  @Roles([...WRITE_ROLES])
  async create(@ContractBody(CreateOpsArtistBody) body: z.output<typeof CreateOpsArtistBody>, @CurrentPrincipal() me: Principal) {
    return this.catalog.createArtist({ name: body.name, reason: body.reason, actorId: me.accountId });
  }

  @Put(':artistId/aliases')
  @ContractRouteSchema({ responses: { 200: Written } })
  @Roles([...WRITE_ROLES])
  @Header('cache-control', 'no-store')
  async putAliases(
    @ContractParams(ArtistAliasParams) params: z.output<typeof ArtistAliasParams>,
    @ContractBody(PutOpsArtistAliasesBody) body: z.output<typeof PutOpsArtistAliasesBody>,
    @CurrentPrincipal() me: Principal,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<{ version: number }> {
    const out = await this.catalog.updateArtistAliases(params.artistId, { aliases: body.aliases, reason: body.reason, ifMatch: ifMatchOf(request), actorId: me.accountId });
    void reply.header('etag', `"${out.version}"`);
    return out;
  }
}

@Controller('v1/ops/places')
export class OpsPlaceController {
  constructor(private readonly catalog: OpsCatalog) {}

  @Get()
  @Header('cache-control', 'no-store')
  @ContractRouteSchema({ responses: { 200: PlacePage } })
  @Roles([...READ_ROLES])
  async list(@ContractQuery(ListOpsPlacesQueryParams) q: z.output<typeof ListOpsPlacesQueryParams>) {
    return this.catalog.listPlaces(q);
  }

  @Post()
  @HttpCode(201)
  @ContractRouteSchema({ responses: { 201: PlaceCreated } })
  @Roles([...WRITE_ROLES])
  async create(@ContractBody(CreateOpsPlaceBody) body: z.output<typeof CreateOpsPlaceBody>, @CurrentPrincipal() me: Principal) {
    return this.catalog.createPlace({ name: body.name, address: body.address, region: body.region, reason: body.reason, actorId: me.accountId });
  }

  @Put(':placeId/aliases')
  @ContractRouteSchema({ responses: { 200: Written } })
  @Roles([...WRITE_ROLES])
  @Header('cache-control', 'no-store')
  async putAliases(
    @ContractParams(PlaceParams) params: z.output<typeof PlaceParams>,
    @ContractBody(PutOpsPlaceAliasesBody) body: z.output<typeof PutOpsPlaceAliasesBody>,
    @CurrentPrincipal() me: Principal,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<{ version: number }> {
    const out = await this.catalog.updatePlaceAliases(params.placeId, { aliases: body.aliases, reason: body.reason, ifMatch: ifMatchOf(request), actorId: me.accountId });
    void reply.header('etag', `"${out.version}"`);
    return out;
  }

  @Patch(':placeId')
  @ContractRouteSchema({ responses: { 200: Written } })
  @Roles([...WRITE_ROLES])
  @Header('cache-control', 'no-store')
  async patch(
    @ContractParams(PlaceParams) params: z.output<typeof PlaceParams>,
    @ContractBody(UpdateOpsPlaceBody) body: z.output<typeof UpdateOpsPlaceBody>,
    @CurrentPrincipal() me: Principal,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<{ version: number }> {
    const out = await this.catalog.updatePlace(params.placeId, {
      ...(body.name !== undefined ? { name: body.name } : {}),
      ...(body.address !== undefined ? { address: body.address } : {}),
      ...(body.region !== undefined ? { region: body.region } : {}),
      ...(body.status !== undefined ? { status: body.status } : {}),
      keepOldNameAsAlias: body.keepOldNameAsAlias,
      reason: body.reason,
      ifMatch: ifMatchOf(request),
      actorId: me.accountId,
    });
    void reply.header('etag', `"${out.version}"`);
    return out;
  }
}

@Controller('v1/ops/productions')
export class OpsProductionAliasController {
  constructor(private readonly catalog: OpsCatalog) {}

  @Put(':productionId/aliases')
  @ContractRouteSchema({ responses: { 200: Written } })
  @Roles([...WRITE_ROLES])
  @Header('cache-control', 'no-store')
  async putAliases(
    @ContractParams(ProductionAliasParams) params: z.output<typeof ProductionAliasParams>,
    @ContractBody(PutOpsProductionAliasesBody) body: z.output<typeof PutOpsProductionAliasesBody>,
    @CurrentPrincipal() me: Principal,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<{ version: number }> {
    const out = await this.catalog.updateProductionAliases(params.productionId, { aliases: body.aliases, reason: body.reason, ifMatch: ifMatchOf(request), actorId: me.accountId });
    void reply.header('etag', `"${out.version}"`);
    return out;
  }
}
