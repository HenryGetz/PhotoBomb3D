import { bakeWaterbombSheet, type BakeOptions, type BakeResult, type TargetTextureSource } from './index.ts';

export interface BakeWorkerRequest {
  readonly id: number;
  readonly source: TargetTextureSource;
  readonly options: BakeOptions;
}

export interface BakeWorkerResponse {
  readonly id: number;
  readonly result: BakeResult;
}

self.onmessage = (event: MessageEvent<BakeWorkerRequest>) => {
  const { id, source, options } = event.data;
  const result = bakeWaterbombSheet(source, options);
  const response: BakeWorkerResponse = { id, result };
  (self as unknown as Worker).postMessage(response, [
    result.sheet.data.buffer,
    result.visibleMask.buffer,
  ]);
};
