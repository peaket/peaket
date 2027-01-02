// 데모 도우미를 부른다. 콘솔과 같은 출처의 경로이고, 데모 서버만 이 경로를 안다.
export const DEMO_APPROVALS_PATH = '/demo/approvals';

export type DemoApprovalAnswer = { isApproved: true } | { isApproved: false; message: string };

const NOT_RUNNING = '데모 승인자 도우미가 켜져 있지 않습니다. 다른 브라우저 창에서 두 번째 총괄 책임자로 로그인해 승인할 수도 있습니다.';

export async function approveAsDemoApprover(commandId: string): Promise<DemoApprovalAnswer> {
  try {
    const res = await fetch(DEMO_APPROVALS_PATH, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ commandId }) });
    if (res.ok) return { isApproved: true };
    const body = (await res.json().catch(() => null)) as { title?: unknown } | null;
    return { isApproved: false, message: typeof body?.title === 'string' ? body.title : NOT_RUNNING };
  } catch {
    return { isApproved: false, message: NOT_RUNNING };
  }
}
