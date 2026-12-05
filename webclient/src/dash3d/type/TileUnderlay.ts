export default class TileUnderlay {
    readonly southwestColor: number;
    readonly southeastColor: number;
    readonly northeastColor: number;
    readonly northwestColor: number;
    readonly textureId: number;
    readonly colour: number;
    readonly flat: boolean;
    ground: Int32Array | null = null; // custom: for a water tile, the ground colours under it (sw, se, ne, nw), for the GPU renderer's shorelines

    constructor(southwestColor: number, southeastColor: number, northeastColor: number, northwestColor: number, textureId: number, color: number, flat: boolean) {
        this.southwestColor = southwestColor;
        this.southeastColor = southeastColor;
        this.northeastColor = northeastColor;
        this.northwestColor = northwestColor;
        this.textureId = textureId;
        this.colour = color;
        this.flat = flat;
    }
}
