// Node globals the engine expects, injected at the top of every browser bundle.
import { Buffer } from 'buffer';

declare const __WEB_ENV__: Record<string, string>;

const g = globalThis as any;
g.Buffer ??= Buffer;
g.global ??= g;
g.process ??= {
    env: __WEB_ENV__,
    platform: 'browser',
    versions: {},
    argv: [],
    cwd: () => '/',
    exit: (code?: number) => console.warn('process.exit called', code),
    on: () => {},
    memoryUsage: () => ({ heapTotal: 0, heapUsed: 0, rss: 0 }),
    hrtime: Object.assign((prev?: [number, number]) => {
        const t = performance.now();
        const s = Math.floor(t / 1000);
        const ns = Math.floor((t % 1000) * 1e6);
        return prev ? [s - prev[0], ns - prev[1]] : [s, ns];
    }, { bigint: () => BigInt(Math.floor(performance.now() * 1e6)) }),
    nextTick: (fn: (...a: unknown[]) => void, ...args: unknown[]) => queueMicrotask(() => fn(...args))
};
g.setImmediate ??= (fn: (...a: unknown[]) => void, ...args: unknown[]) => setTimeout(fn, 0, ...args);
