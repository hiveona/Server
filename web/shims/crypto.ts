// Browser versions of the few `crypto` helpers the engine uses.
export function randomUUID(): `${string}-${string}-${string}-${string}-${string}` {
    if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
    const b = randomBytes(16);
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}` as any;
}
export function randomBytes(n: number): Uint8Array {
    const b = new Uint8Array(n);
    globalThis.crypto.getRandomValues(b);
    return b;
}
export function createHash(_alg: string): never {
    throw new Error('crypto.createHash is not available in the browser build');
}
export const webcrypto = globalThis.crypto;
export default { randomUUID, randomBytes, createHash, webcrypto };
