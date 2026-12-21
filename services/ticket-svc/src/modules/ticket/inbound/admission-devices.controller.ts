// 계정 입장 기기 HTTP 처리기(openapi GET/POST /v1/admission-devices, POST activation, DELETE).
// 팬 쿠키 경로다(gw-fan이 x-user-id·x-session-id·x-user-aud:fan을 넘긴다). 계정은 세션 신원에서만 읽는다.
import { Controller, Delete, Get, HttpCode, Post } from '@nestjs/common';
import {
  CreateAdmissionDeviceActivationParams,
  CreateAdmissionDeviceActivationResponse,
  CreateAdmissionDeviceBody,
  CreateAdmissionDeviceResponse,
  DeleteAdmissionDeviceParams,
  DeleteAdmissionDeviceResponse,
  ListAdmissionDevicesResponse,
} from '@peaket/contracts/openapi/tickets';
import { ContractBody, ContractParams, ContractRouteSchema, CurrentPrincipal, ProblemError, type Principal, Roles } from '@peaket/platform';
import type { z } from 'zod';
import { AdmissionDeviceError, AdmissionDevices } from '../application/admission-devices.js';

function problem(e: unknown): never {
  if (e instanceof AdmissionDeviceError) {
    switch (e.code) {
      case 'INVALID_KEY':
        throw new ProblemError({ type: 'invalid-device-key', status: 422, title: '기기 공개키가 P-256 곡선 위의 점이 아닙니다' });
      case 'INVALID_DEVICE':
        throw new ProblemError({ type: 'invalid-admission-device', status: 422, title: '입장 기기 정보가 올바르지 않습니다' });
      case 'LIMIT':
        throw new ProblemError({ type: 'admission-device-limit', status: 409, title: '등록할 수 있는 입장 기기 수를 넘었습니다(최대 3대)' });
      case 'NOT_FOUND':
        throw new ProblemError({ type: 'not-found', status: 404, title: '찾을 수 없습니다' });
    }
  }
  throw e;
}

@Controller('v1/admission-devices')
export class AdmissionDevicesController {
  constructor(private readonly devices: AdmissionDevices) {}

  @Get()
  @Roles(['fan'])
  @ContractRouteSchema({ responses: { 200: ListAdmissionDevicesResponse } })
  async list(@CurrentPrincipal() me: Principal): Promise<z.output<typeof ListAdmissionDevicesResponse>> {
    return { items: (await this.devices.list(me.accountId)).items as z.output<typeof ListAdmissionDevicesResponse>['items'] };
  }

  @Post()
  @HttpCode(201)
  @Roles(['fan'])
  @ContractRouteSchema({ body: CreateAdmissionDeviceBody, responses: { 201: CreateAdmissionDeviceResponse } })
  async register(
    @ContractBody(CreateAdmissionDeviceBody) body: z.output<typeof CreateAdmissionDeviceBody>,
    @CurrentPrincipal() me: Principal,
  ): Promise<z.output<typeof CreateAdmissionDeviceResponse>> {
    try {
      return await this.devices.register(me.accountId, {
        publicKeyJwk: body.publicKeyJwk,
        name: body.name,
        platform: body.platform,
        ...(body.clientDeviceId !== undefined ? { clientDeviceId: body.clientDeviceId } : {}),
        ...(body.replaceDeviceId !== undefined ? { replaceDeviceId: body.replaceDeviceId } : {}),
      });
    } catch (e) {
      problem(e);
    }
  }

  @Post(':deviceId/activation')
  @HttpCode(200)
  @Roles(['fan'])
  @ContractRouteSchema({ params: CreateAdmissionDeviceActivationParams, responses: { 200: CreateAdmissionDeviceActivationResponse } })
  async activate(
    @ContractParams(CreateAdmissionDeviceActivationParams) params: z.output<typeof CreateAdmissionDeviceActivationParams>,
    @CurrentPrincipal() me: Principal,
  ): Promise<z.output<typeof CreateAdmissionDeviceActivationResponse>> {
    try {
      return await this.devices.activate(me.accountId, params.deviceId);
    } catch (e) {
      problem(e);
    }
  }

  @Delete(':deviceId')
  @Roles(['fan'])
  @ContractRouteSchema({ params: DeleteAdmissionDeviceParams, responses: { 200: DeleteAdmissionDeviceResponse } })
  async remove(
    @ContractParams(DeleteAdmissionDeviceParams) params: z.output<typeof DeleteAdmissionDeviceParams>,
    @CurrentPrincipal() me: Principal,
  ): Promise<z.output<typeof DeleteAdmissionDeviceResponse>> {
    try {
      return await this.devices.remove(me.accountId, params.deviceId);
    } catch (e) {
      problem(e);
    }
  }
}
