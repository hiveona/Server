// Browser entry: runs the whole game world inside a Web Worker.
import FontType from '#/cache/config/FontType.js';
import WordEnc from '#/cache/wordenc/WordEnc.js';
import World from '#/engine/World.js';
import AutoPlay from '#/engine/AutoPlay.js';
import Party from '#/engine/Party.js';
import Fog from '#/engine/Fog.js';
import Island from '#/engine/Island.js';
import Stations from '#/engine/Stations.js';
import Boat from '#/engine/Boat.js';
import WorkerServer from '#/server/worker/WorkerServer.js';

const world = World as any;

FontType.load('data/pack');
WordEnc.load('data/pack');
world.reload();
world.gameMap.init();

await World.start(false, true);

new WorkerServer().start();

// The engine skips autosaves inside a web worker. On a phone people often just
// close the tab, so save every 30 seconds and whenever the page is hidden.
function autosave() {
    for (const player of world.players) {
        world.loginThread.postMessage({ type: 'player_autosave', username: player.username, save: player.save() });
    }
}
setInterval(autosave, 30_000);

// bot scripts: the page sends commands, the world answers with status for the overlay
AutoPlay.onStatus = status => self.postMessage({ type: 'bot', status });
AutoPlay.onReply = reply => self.postMessage({ type: 'bot', reply });
// party: several of your characters in this world, one played by the client
Party.onReply = reply => self.postMessage({ type: 'party', reply });
// locked areas on the maps, and where your characters are
Fog.onReply = reply => self.postMessage({ type: 'fog', reply });
// island projects and the upgrade board (Menu > Island)
Island.onReply = reply => self.postMessage({ type: 'island', reply });
// crafting stations: tap one for its make menu
Stations.onReply = reply => self.postMessage({ type: 'station', reply });
// the test sailing boat: board, step off (the sailing itself is in the client)
Boat.onReply = reply => self.postMessage({ type: 'boat', reply });

const serverHandler = self.onmessage!;
self.onmessage = (e: MessageEvent) => {
    if (e.data?.type === 'autosave') {
        autosave();
        return;
    }
    if (e.data?.type === 'bot') {
        AutoPlay.command(e.data.cmd);
        return;
    }
    if (e.data?.type === 'party') {
        Party.command(e.data.cmd);
        return;
    }
    if (e.data?.type === 'fog') {
        Fog.command(e.data.cmd);
        return;
    }
    if (e.data?.type === 'island') {
        Island.command(e.data.cmd);
        return;
    }
    if (e.data?.type === 'station') {
        Stations.command(e.data.cmd);
        return;
    }
    if (e.data?.type === 'boat') {
        Boat.command(e.data.cmd);
        return;
    }
    serverHandler.call(self, e);
};

self.postMessage({ type: 'ready' });
