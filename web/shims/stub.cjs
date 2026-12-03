// Catch-all stub for Node-only modules (database drivers, metrics, sockets...).
// Anything touched at runtime becomes a harmless no-op so code paths that the
// single-player browser build never uses can still be bundled.

function makeStub(name) {
    const fn = function () {
        return stub;
    };
    const stub = new Proxy(fn, {
        get(_t, prop) {
            if (prop === '__esModule') return false;
            if (prop === 'default') return stub;
            if (prop === Symbol.toPrimitive) return () => '';
            if (prop === 'then') return undefined;
            if (prop === Symbol.iterator) return function* () {};
            return stub;
        },
        apply() {
            return stub;
        },
        construct() {
            return stub;
        }
    });
    return stub;
}

module.exports = makeStub('stub');
