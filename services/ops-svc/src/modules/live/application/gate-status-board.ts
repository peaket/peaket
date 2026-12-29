// 관제 입장 탭의 현황 한 장(SCR-029, ADR-0653). ticket-svc의 현황에, 다른 곳이 가진 두 값(기기에 스태프가 로그인했는가, 스캔 판정 시간)을 더한다.
// 더하는 값을 읽지 못하면 그 칸만 비운다. 현황까지 막으면 관제가 아무것도 보지 못한다.
import type { GateStatus, GateStatusReader, ScanJudgeTime, SignedInDevices } from '../domain/ports.js';

export interface GateStatusBoardDeps {
  readonly ticket: GateStatusReader;
  readonly signedIn?: SignedInDevices;
  readonly judgeTime?: ScanJudgeTime;
  readonly onError?: (what: 'signed-in' | 'judge-time', err: unknown) => void;
  /** 모듈이 내려갈 때 연결을 닫는다 */
  readonly onClose?: () => void;
}

export class GateStatusBoard implements GateStatusReader {
  constructor(private readonly d: GateStatusBoardDeps) {}

  async read(eventId: string): Promise<GateStatus> {
    const [status, judgeP95Seconds] = await Promise.all([this.d.ticket.read(eventId), this.#judgeP95Seconds()]);
    const signedIn = await this.#signedIn(status.devices.map((d) => d.deviceId));
    return {
      ...status,
      devices: status.devices.map((device) => {
        const staffLoggedIn = signedIn?.get(device.deviceId);
        return staffLoggedIn === undefined ? device : { ...device, staffLoggedIn };
      }),
      ...(judgeP95Seconds === null ? {} : { judgeP95Seconds }),
    };
  }

  /** Nest가 모듈을 내릴 때 부른다 */
  onModuleDestroy(): void {
    this.d.onClose?.();
  }

  async #signedIn(deviceIds: readonly string[]): Promise<ReadonlyMap<string, boolean> | undefined> {
    if (deviceIds.length === 0) return undefined;
    try {
      return await this.d.signedIn?.read(deviceIds);
    } catch (err) {
      this.d.onError?.('signed-in', err);
      return undefined;
    }
  }

  async #judgeP95Seconds(): Promise<number | null> {
    try {
      return (await this.d.judgeTime?.p95Seconds()) ?? null;
    } catch (err) {
      this.d.onError?.('judge-time', err);
      return null;
    }
  }
}
