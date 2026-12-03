// The browser build uses real Web Workers; these exist only so imports resolve.
export const parentPort = null;
export const workerData = {};
export const isMainThread = false;
export class Worker {
    constructor() {
        throw new Error('worker_threads.Worker is not available in the browser build');
    }
}
export default { parentPort, workerData, isMainThread, Worker };
