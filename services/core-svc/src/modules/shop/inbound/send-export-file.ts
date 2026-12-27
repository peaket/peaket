// 받는 층: 다 만든 명단 파일을 조각마다 보낸다. 큰 파일을 하나로 이어 붙여 메모리를 두 배로 쓰지 않는다.
import { Readable } from 'node:stream';
import type { FastifyReply } from 'fastify';
import type { ExportFile } from '../domain/export-file.js';

export function sendExportFile(reply: FastifyReply, file: ExportFile): void {
  void reply.header('content-type', file.contentType);
  void reply.header('content-length', file.chunks.reduce((sum, c) => sum + c.byteLength, 0));
  void reply.header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(file.filename)}`);
  void reply.send(Readable.from(file.chunks));
}
