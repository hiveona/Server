// Network sockets are not used in single-player; real WebSocket kept for completeness.
export const WebSocket = globalThis.WebSocket;
export class WebSocketServer {
    constructor() {
        throw new Error('WebSocketServer is not available in the browser build');
    }
}
export default WebSocket;
