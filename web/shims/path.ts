// Minimal posix `path` for the browser build.

export const sep = '/';

export function normalize(p: string): string {
    const abs = p.startsWith('/');
    const out: string[] = [];
    for (const part of p.replace(/\\/g, '/').split('/')) {
        if (part === '' || part === '.') continue;
        if (part === '..') out.pop();
        else out.push(part);
    }
    return (abs ? '/' : '') + out.join('/') || '.';
}

export function join(...parts: string[]): string {
    return normalize(parts.filter(Boolean).join('/'));
}

export function resolve(...parts: string[]): string {
    return normalize(parts.filter(Boolean).join('/'));
}

export function basename(p: string, ext?: string): string {
    const base = p.replace(/\\/g, '/').replace(/\/+$/, '').split('/').pop() ?? '';
    return ext && base.endsWith(ext) ? base.slice(0, -ext.length) : base;
}

export function dirname(p: string): string {
    const s = p.replace(/\\/g, '/').replace(/\/+$/, '');
    const i = s.lastIndexOf('/');
    return i <= 0 ? (i === 0 ? '/' : '.') : s.slice(0, i);
}

export function extname(p: string): string {
    const base = basename(p);
    const i = base.lastIndexOf('.');
    return i <= 0 ? '' : base.slice(i);
}

export function relative(_from: string, to: string): string {
    return to;
}

const path = { sep, normalize, join, resolve, basename, dirname, extname, relative };
export const posix = path;
export default path;
