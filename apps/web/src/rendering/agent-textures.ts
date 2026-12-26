import { Emote } from '@gridlock/contracts';
import { Graphics, type Application, type Texture } from 'pixi.js';
import { mapTokens } from '../theme/map-tokens';

/** Normalized, language-free pictograms: queue, signal, bolt, run-red, phone,
 * weave, near-miss, crash, tow, wrench, parking search, cup, pull-over, walker, check. */
export const EMOTE_PATHS: Readonly<Record<number, readonly (readonly number[])[]>> = {
  [Emote.longQueue]: [
    [4, 7, 8, 7, 8, 16, 4, 16, 4, 7],
    [10, 7, 14, 7, 14, 16, 10, 16, 10, 7],
    [17, 7, 17, 16],
  ],
  [Emote.longRed]: [
    [9, 3, 15, 3, 15, 19, 9, 19, 9, 3],
    [11, 6, 13, 6],
    [11, 11, 13, 11],
    [11, 16, 13, 16],
  ],
  [Emote.speeding]: [[14, 3, 6, 13, 12, 13, 10, 21, 19, 10, 13, 10, 14, 3]],
  [Emote.ranRed]: [
    [5, 4, 5, 18],
    [3, 5, 7, 5],
    [10, 12, 21, 12, 17, 8],
    [21, 12, 17, 16],
  ],
  [Emote.distracted]: [
    [8, 3, 16, 3, 16, 21, 8, 21, 8, 3],
    [11, 17, 13, 17],
  ],
  [Emote.weaving]: [
    [5, 20, 17, 15, 6, 10, 17, 4],
    [12, 4, 17, 4, 17, 9],
  ],
  [Emote.nearMiss]: [
    [5, 4, 9, 11, 5, 19],
    [19, 4, 15, 11, 19, 19],
    [12, 5, 12, 12],
    [12, 16, 12, 18],
  ],
  [Emote.crashed]: [
    [12, 2, 14, 8, 21, 5, 17, 12, 22, 17, 15, 16, 12, 22, 9, 16, 2, 18, 7, 12, 3, 5, 10, 8, 12, 2],
  ],
  [Emote.helpComing]: [
    [4, 18, 4, 13, 11, 13, 14, 18, 20, 18, 20, 10, 14, 5, 14, 12, 11, 12],
    [6, 20, 8, 20],
    [16, 20, 18, 20],
  ],
  [Emote.brokenDown]: [[6, 3, 5, 8, 9, 12, 17, 20, 20, 17, 12, 9, 8, 5, 3, 6]],
  [Emote.seekingParking]: [
    [4, 19, 4, 4, 12, 4, 12, 11, 4, 11],
    [17, 12, 21, 16, 17, 20, 13, 16, 17, 12],
    [20, 19, 22, 22],
  ],
  [Emote.driveThru]: [
    [5, 7, 16, 7, 15, 20, 6, 20, 5, 7],
    [16, 9, 21, 9, 21, 14, 16, 14],
    [10, 6, 12, 2, 16, 2],
  ],
  [Emote.pullingOver]: [
    [4, 5, 10, 5, 10, 15, 18, 15],
    [14, 11, 18, 15, 14, 19],
    [21, 4, 21, 21],
  ],
  [Emote.waitingToCross]: [
    [11, 3, 13, 3, 13, 5, 11, 5, 11, 3],
    [12, 7, 12, 14, 7, 20],
    [12, 14, 17, 20],
    [6, 11, 12, 8, 18, 11],
    [3, 22, 21, 22],
  ],
  [Emote.arrivedOnTime]: [[4, 12, 10, 18, 21, 5]],
};

export function emoteTextures(app: Application): Texture[] {
  const textures: Texture[] = [];
  for (const [id, paths] of Object.entries(EMOTE_PATHS)) {
    const g = new Graphics()
      .roundRect(0, 0, 28, 28, mapTokens.agents.emoteRadius)
      .fill(mapTokens.color.emoteBubble)
      .stroke({ color: mapTokens.color.emoteOutline, width: 1 });
    g.poly([11, 28, 14, 31, 17, 28]).fill(mapTokens.color.emoteBubble);
    for (const path of paths) {
      g.moveTo(path[0]! + 2, path[1]! + 2);
      for (let i = 2; i < path.length; i += 2) g.lineTo(path[i]! + 2, path[i + 1]! + 2);
    }
    g.stroke({
      color: mapTokens.color.emoteOutline,
      width: mapTokens.agents.emoteStroke,
      cap: 'round',
      join: 'round',
    });
    textures[Number(id)] = app.renderer.generateTexture({
      target: g,
      resolution: mapTokens.agents.emoteResolution,
    });
    g.destroy();
  }
  return textures;
}
