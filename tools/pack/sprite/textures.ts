import Packet from '#/io/Packet.js';
import { convertImage } from '#tools/pack/PixPack.js';
import Environment from '#/util/Environment.js';
import Jagfile from '#/io/Jagfile.js';
import { TexturePack } from '#tools/pack/PackFile.js';

export async function packClientTexture() {
    const index = Packet.alloc(3);

    const all = [];
    // the 2004 cache had 50; Wenmoor adds its own after them (the client has room for 64)
    for (let id = 0; id < 64 && TexturePack.getById(id); id++) {
        all.push(await convertImage(index, `${Environment.BUILD_SRC_DIR}/textures`, TexturePack.getById(id)));
    }

    const textures = Jagfile.new();
    textures.write('index.dat', index);
    for (let id = 0; id < all.length; id++) {
        textures.write(`${id}.dat`, all[id]);
    }
    textures.save('data/pack/client/textures');
}
