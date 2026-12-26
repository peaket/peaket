// 지금 보이는 값을 믿을 수 없을 때의 띠. 까닭과 [다시 불러오기]를 함께 둔다.
export function ReloadBanner({ text, onReload }: { text: string; onReload(): void }) {
  return (
    <div className="banner banner-warning" role="alert">
      <div className="banner-body">
        {text}{' '}
        <button className="btn btn-outline btn-sm" type="button" onClick={onReload}>
          다시 불러오기
        </button>
      </div>
    </div>
  );
}
