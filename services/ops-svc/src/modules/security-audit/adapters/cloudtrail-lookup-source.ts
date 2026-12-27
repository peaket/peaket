// CloudTrail LookupEvents 어댑터(F-09-6-t1, BOT-140, 시험 S441-07).
// 정본: docs/review/plans/F-09-6-t1.md §1.2 C·§5.3 T1-3·T1-4, ADR-0441 결정 2.
// 조직 추적 S3 버킷을 읽지 않고, 계정의 기본 이벤트 기록(90일)에서 설정한 지역의 최근 창만 읽는다.
// 실제 AWS 호출은 job 진입점이 만든 CloudTrailSdkClient만 한다.
import { CloudTrailClient, LookupEventsCommand } from '@aws-sdk/client-cloudtrail';

/** LookupEvents 한 번의 입력. 시험 가짜 클라이언트가 이 모양만 본다. */
export interface CloudTrailLookupInput {
  readonly StartTime: Date;
  readonly EndTime: Date;
  readonly NextToken?: string;
}

export interface CloudTrailLookupPage {
  readonly Events?: readonly { readonly CloudTrailEvent?: string }[];
  readonly NextToken?: string;
}

/** 지역별 CloudTrail 클라이언트 포트. 실제 SDK 래퍼는 CloudTrailSdkClient다. */
export interface CloudTrailLookupClient {
  lookupEvents(input: CloudTrailLookupInput): Promise<CloudTrailLookupPage>;
}

export interface CloudTrailWindow {
  readonly events: unknown[];
  readonly pages: number;
  readonly skipped: number;
  readonly errors: readonly { readonly region: string; readonly message: string }[];
}

export interface CloudTrailLookupSourceOptions {
  readonly clients: Readonly<Record<string, CloudTrailLookupClient>>;
}

/** CloudTrailEvent 글을 객체로 푼다. 글이 없거나 JSON 객체가 아니면 undefined(건너뛴 것으로 센다) */
function cloudTrailEventOf(raw: string | undefined): object | undefined {
  if (typeof raw !== 'string') return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/** 지역마다 LastToken 페이지를 따라가며 CloudTrailEvent JSON을 푼다. 한 지역 실패는 다른 지역을 막지 않는다. */
export class CloudTrailLookupSource {
  private readonly clients: Readonly<Record<string, CloudTrailLookupClient>>;

  constructor(options: CloudTrailLookupSourceOptions) {
    this.clients = options.clients;
  }

  async readWindow(window: { fromMs: number; toMs: number }): Promise<CloudTrailWindow> {
    const events: unknown[] = [];
    const errors: { region: string; message: string }[] = [];
    let pages = 0;
    let skipped = 0;

    for (const [region, client] of Object.entries(this.clients)) {
      let nextToken: string | undefined;
      try {
        do {
          const page = await client.lookupEvents({
            StartTime: new Date(window.fromMs),
            EndTime: new Date(window.toMs),
            ...(nextToken === undefined ? {} : { NextToken: nextToken }),
          });
          pages += 1;
          for (const item of page.Events ?? []) {
            const event = cloudTrailEventOf(item.CloudTrailEvent);
            if (event === undefined) skipped += 1;
            else events.push(event);
          }
          nextToken = page.NextToken;
        } while (nextToken);
      } catch (error) {
        errors.push({ region, message: error instanceof Error ? error.message : String(error) });
      }
    }

    return { events, pages, skipped, errors };
  }
}

/** 실제 AWS SDK 래퍼. job 진입점만 만든다. */
export class CloudTrailSdkClient implements CloudTrailLookupClient {
  private readonly client: CloudTrailClient;

  constructor(client: CloudTrailClient) {
    this.client = client;
  }

  async lookupEvents(input: CloudTrailLookupInput): Promise<CloudTrailLookupPage> {
    const page = await this.client.send(
      new LookupEventsCommand({
        StartTime: input.StartTime,
        EndTime: input.EndTime,
        ...(input.NextToken === undefined ? {} : { NextToken: input.NextToken }),
      }),
    );
    return {
      Events: (page.Events ?? []).map((event) => ({ CloudTrailEvent: event.CloudTrailEvent })),
      ...(page.NextToken === undefined ? {} : { NextToken: page.NextToken }),
    };
  }
}
