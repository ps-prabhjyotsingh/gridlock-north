/**
 * Web Worker entry point. The app starts it with a one-line module:
 *   import '@gridlock/sim/worker';
 */
import { SimDriver } from './driver';

const PUMP_INTERVAL_MS = 16;

/**
 * The parts of a dedicated worker's global scope the driver uses. Declared here
 * rather than taken from the WebWorker lib, so apps that type-check this file
 * with DOM libs compile it too.
 */
interface WorkerScope {
  postMessage(message: unknown, transfer: Transferable[]): void;
  addEventListener(type: 'message', listener: (event: MessageEvent<unknown>) => void): void;
}

const scope = self as unknown as WorkerScope;
const driver = new SimDriver({
  post: (message, transfer) => scope.postMessage(message, transfer),
  now: () => performance.now(),
});

scope.addEventListener('message', (event) => driver.handle(event.data));
setInterval(() => driver.pump(), PUMP_INTERVAL_MS);
