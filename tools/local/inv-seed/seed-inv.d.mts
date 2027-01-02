// 서비스 시험이 시드를 읽을 때 쓰는 형 선언. 행은 inv 표의 칸 이름 그대로이고, 시험이 필요한 칸만 꺼내 쓴다.
export type InvSeedRow = Record<string, any>;

export interface InvSeed {
  eventId: string;
  requests: InvSeedRow[];
  steps: InvSeedRow[];
  behaviors: InvSeedRow[];
  links: InvSeedRow[];
  bundles: Record<string, any>;
}

export function buildInvSeed(o: { eventId: string; performanceDate?: string; ingestedAt?: string; saleStartMs?: number; accountIdOf?: (name: string) => string; seed?: string; seats?: number; queueSize?: number; windowMs?: number; botRatio?: number }): InvSeed;

export function writeInvSeed(seed: InvSeed, o: { url: string; user?: string; password?: string }): Promise<any>;
