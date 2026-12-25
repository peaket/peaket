// Amazon SES v2로 메일 한 통을 보내는 공용 부품(core-svc 알림 발송, identity-svc 관리자·스태프 메일이 함께 쓴다, ADR-0562).
// SDK 자체 재시도는 끈다: 부르는 쪽의 재시도 하나만 쓴다. SDK는 부르는 서비스가 넘긴다(platform은 이 패키지에 의존하지 않는다).
// 열람·누름 추적은 HTML 본문에만 붙으므로, 한 번 쓰는 링크를 담는 메일은 글 본문으로만 보낸다.

export interface SesSendInput {
  FromEmailAddress: string;
  Destination: { ToAddresses: string[] };
  ReplyToAddresses?: string[];
  Content: {
    Simple: {
      Subject: { Data: string; Charset: 'UTF-8' };
      Body: { Text: { Data: string; Charset: 'UTF-8' }; Html?: { Data: string; Charset: 'UTF-8' } };
      Headers?: { Name: string; Value: string }[];
    };
  };
  ConfigurationSetName: string;
  EmailTags: { Name: string; Value: string }[];
}
export interface SesClientLike {
  send(input: SesSendInput): Promise<{ MessageId?: string }>;
}

/** 연결·응답 상한 [가정]. 문자 대행·웹 푸시 전송기의 10초와 같다 */
const CONNECTION_TIMEOUT_MS = 3_000;
const REQUEST_TIMEOUT_MS = 10_000;

/** `@aws-sdk/client-sesv2`에서 쓰는 두 이름 */
export interface SesSdk {
  SESv2Client: new (c: { region: string; maxAttempts: number; requestHandler: { connectionTimeout: number; requestTimeout: number; throwOnRequestTimeout: boolean } }) => { send(command: never): Promise<unknown> };
  SendEmailCommand: new (input: SesSendInput) => unknown;
}

/** 역할(Pod Identity)로 붙는 실제 클라이언트. 정적 키는 두지 않는다 */
export function sesClientOf(sdk: SesSdk, region: string, timeouts: { connectMs?: number; requestMs?: number } = {}): SesClientLike {
  const client = new sdk.SESv2Client({
    region,
    maxAttempts: 1,
    // SDK 기본값에는 시간 상한이 없다. 응답 없는 호출이 임대(120초)보다 길면 다른 워커가 같은 메일을 다시 보낸다
    requestHandler: { connectionTimeout: timeouts.connectMs ?? CONNECTION_TIMEOUT_MS, requestTimeout: timeouts.requestMs ?? REQUEST_TIMEOUT_MS, throwOnRequestTimeout: true },
  });
  return {
    send: async (input) => {
      const out = (await client.send(new sdk.SendEmailCommand(input) as never)) as { MessageId?: string };
      return { ...(out.MessageId ? { MessageId: out.MessageId } : {}) };
    },
  };
}
