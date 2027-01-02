// 규칙 돌려 보기 API(SCR-070 ⑥, ADR-0701). 지정 확인과 켜짐 확인은 응용 층이 한다. 응답은 Cache-Control: no-store다.
import { Controller, Get, Header, HttpCode, Post, UseGuards } from '@nestjs/common';
import {
  CreateOpsEventFraudRuleTrialBody,
  CreateOpsEventFraudRuleTrialParams,
  CreateOpsEventFraudRuleTrialResponse,
  ListOpsEventFraudRuleTrialsParams,
  ListOpsEventFraudRuleTrialsQueryParams,
  ListOpsEventFraudRuleTrialsResponse,
  ListOpsFraudRuleTrialClustersParams,
  ListOpsFraudRuleTrialClustersResponse,
  CreateOpsFraudRuleTrialVerdictBody,
  CreateOpsFraudRuleTrialVerdictParams,
  CreateOpsFraudRuleTrialVerdictResponse,
} from '@peaket/contracts/openapi/investigations';
import { ContractBody, ContractParams, ContractQuery, ContractRouteSchema, CurrentPrincipal, IdempotencyRequest, Idempotent, Roles, type Principal } from '@peaket/platform';
import type { z } from 'zod';
import { OPS_ROLES, type AdminRole } from '../../admin-accounts/index.js';
import { toProblemError } from '../application/problem-answer.js';
import { Investigations, type FraudActor } from '../application/investigations.js';
import { InvestigatorRoleGuard } from './investigator-role.guard.js';

const TRIAL_PAGE_DEFAULT = 20;
const actorOf = (me: Principal): FraudActor => ({ accountId: me.accountId, role: me.role ?? 'viewer' });

async function answer<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    throw toProblemError(error);
  }
}

@Controller('v1/ops')
@UseGuards(InvestigatorRoleGuard)
export class RuleTrialsController {
  constructor(private readonly investigations: Investigations) {}

  @Get('events/:eventId/fraud-rule-trials')
  @Header('Cache-Control', 'no-store')
  @Roles([...OPS_ROLES] as AdminRole[])
  @ContractRouteSchema({ params: ListOpsEventFraudRuleTrialsParams, responses: { 200: ListOpsEventFraudRuleTrialsResponse } })
  list(
    @ContractParams(ListOpsEventFraudRuleTrialsParams) params: z.output<typeof ListOpsEventFraudRuleTrialsParams>,
    @ContractQuery(ListOpsEventFraudRuleTrialsQueryParams) query: z.output<typeof ListOpsEventFraudRuleTrialsQueryParams>,
    @CurrentPrincipal() me: Principal,
  ) {
    return answer(this.investigations.listRuleTrials(actorOf(me), params.eventId, { ...(query.cursor === undefined ? {} : { cursor: query.cursor }), limit: query.limit ?? TRIAL_PAGE_DEFAULT }));
  }

  @Post('events/:eventId/fraud-rule-trials')
  @HttpCode(202)
  @Header('Cache-Control', 'no-store')
  @Roles([...OPS_ROLES] as AdminRole[])
  @Idempotent({ operation: 'CREATE_FRAUD_RULE_TRIAL' })
  @ContractRouteSchema({ params: CreateOpsEventFraudRuleTrialParams, responses: { 202: CreateOpsEventFraudRuleTrialResponse } })
  start(
    @ContractParams(CreateOpsEventFraudRuleTrialParams) params: z.output<typeof CreateOpsEventFraudRuleTrialParams>,
    @ContractBody(CreateOpsEventFraudRuleTrialBody) body: z.output<typeof CreateOpsEventFraudRuleTrialBody>,
    @CurrentPrincipal() me: Principal,
    @IdempotencyRequest() idem: IdempotencyRequest,
  ) {
    return answer(this.investigations.startRuleTrial(actorOf(me), params.eventId, body as Parameters<Investigations['startRuleTrial']>[2], idem));
  }

  @Get('fraud-rule-trials/:trialId/clusters')
  @Header('Cache-Control', 'no-store')
  @Roles([...OPS_ROLES] as AdminRole[])
  @ContractRouteSchema({ params: ListOpsFraudRuleTrialClustersParams, responses: { 200: ListOpsFraudRuleTrialClustersResponse } })
  clusters(@ContractParams(ListOpsFraudRuleTrialClustersParams) params: z.output<typeof ListOpsFraudRuleTrialClustersParams>, @CurrentPrincipal() me: Principal) {
    return answer(this.investigations.ruleTrialClusters(actorOf(me), params.trialId));
  }

  @Post('fraud-rule-trial-clusters/:rowId/verdicts')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Roles([...OPS_ROLES] as AdminRole[])
  @ContractRouteSchema({ params: CreateOpsFraudRuleTrialVerdictParams, responses: { 200: CreateOpsFraudRuleTrialVerdictResponse } })
  setVerdict(
    @ContractParams(CreateOpsFraudRuleTrialVerdictParams) params: z.output<typeof CreateOpsFraudRuleTrialVerdictParams>,
    @ContractBody(CreateOpsFraudRuleTrialVerdictBody) body: z.output<typeof CreateOpsFraudRuleTrialVerdictBody>,
    @CurrentPrincipal() me: Principal,
  ) {
    return answer(this.investigations.setRuleTrialVerdict(actorOf(me), params.rowId, body.verdict));
  }
}
