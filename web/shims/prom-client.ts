// No-op metrics for the browser build.
class Metric {
    constructor(_opts?: unknown) {}
    inc() {}
    dec() {}
    set() {}
    observe() {}
    reset() {}
    labels() {
        return this;
    }
    startTimer() {
        return () => 0;
    }
}
export class Counter extends Metric {}
export class Gauge extends Metric {}
export class Histogram extends Metric {}
export class Summary extends Metric {}
export const register = { metrics: async () => '', contentType: 'text/plain', registerMetric() {}, clear() {} };
export function collectDefaultMetrics() {}
export default { Counter, Gauge, Histogram, Summary, register, collectDefaultMetrics };
