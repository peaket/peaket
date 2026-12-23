// 방금 한 일의 결과 한 줄(성공·실패)
export interface Notice {
  kind: 'ok' | 'error';
  text: string;
}

export function NoticeBanner({ notice }: { notice: Notice | null }) {
  if (notice === null) return null;
  const isOk = notice.kind === 'ok';
  return (
    <div className={isOk ? 'banner banner-success' : 'banner banner-danger'} role={isOk ? 'status' : 'alert'}>
      <i className={isOk ? 'ic ic-check-circle' : 'ic ic-alert-circle'} aria-hidden="true" />
      <div className="banner-body">{notice.text}</div>
    </div>
  );
}
