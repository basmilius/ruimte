import { mediaPorts } from './media-ports';
import { type FromWorker, serveRecorder, type ToWorker } from './recorder-worker';

/* The recording worker: `recorder-worker.ts` on the browser's own clock, canvas, encoder and muxer. */
const scope = self as unknown as {
    postMessage(message: FromWorker, transfer: Transferable[]): void;
    onmessage: ((event: MessageEvent<ToWorker>) => void) | null;
};

const handle = serveRecorder(mediaPorts(), (message, transfer = []) => scope.postMessage(message, transfer));
scope.onmessage = (event) => handle(event.data);
