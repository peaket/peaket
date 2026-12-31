// 퍼블리싱 화면(고정 값)의 경로표. 실제 연결 화면은 이 폴더를 가져오지 않으며, 앱은 이 덩어리를 따로 싣는다(app/App.tsx).
import { BoxOfficePreview } from "./BoxOfficePreview";
import { InvitationsPreview } from "./InvitationsPreview";
import { LoginPreview } from "./LoginPreview";
import { ManagePreview } from "./ManagePreview";
import { PaperExchangePreview } from "./PaperExchangePreview";
import { PreviewCatalogScreen } from "./PreviewCatalogScreen";
import { ScanPreview } from "./ScanPreview";
import { SetupPreview } from "./SetupPreview";
import { SyncPreview } from "./SyncPreview";
import { SystemPreview } from "./SystemPreview";

export default function PreviewRoutes({ pathname }: { pathname: string }) {
  switch (pathname) {
    case "/":
    case "/login":
      return <LoginPreview />;
    case "/enroll":
      return <LoginPreview enroll />;
    case "/setup":
      return <SetupPreview />;
    case "/scan":
      return <ScanPreview />;
    case "/sync":
      return <SyncPreview />;
    case "/manage":
      return <ManagePreview />;
    case "/box-office":
      return <BoxOfficePreview />;
    case "/invitations":
      return <InvitationsPreview />;
    case "/paper-exchange":
      return <PaperExchangePreview />;
    case "/error":
      return <SystemPreview />;
    case "/preview":
      // 개발 서버에서만 연다. 운영 빌드에서는 없는 주소(404)다
      return import.meta.env.DEV ? <PreviewCatalogScreen /> : <SystemPreview notFound />;
    default:
      return <SystemPreview notFound />;
  }
}
