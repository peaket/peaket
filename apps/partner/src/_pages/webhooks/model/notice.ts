/** 방금 한 일의 결과. 화면 맨 위 한 자리에 보인다 */
export interface WebhookNotice {
  kind: 'ok' | 'error';
  text: string;
}

/** 새 일을 시작할 때 null로 지운다 */
export type SetWebhookNotice = (notice: WebhookNotice | null) => void;
