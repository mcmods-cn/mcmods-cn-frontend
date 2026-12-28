import { createSky } from "../pixel-scene/sky-primitives.ts";

export const { paintSky, skyOrbit } = createSky({
  radius: 37, smallScale: 1.95, smallCloudY: 1.2,
  cloudOpacity: .91, smallOpacity: .62, cloudDimming: .52, edgeOpacity: .58,
  palette: [
    [0x87c6fa, 0x0b112e], [0xa5d9ff, 0x181e4c], [0xb6e3ff, 0x202959], [0xc9edff, 0x2a3569],
    [0xd4f2ff, 0x323873], [0xe3f7ff, 0x474784], [0xecfcff, 0x56518c], [0xfffce7, 0x856595],
  ],
  layers: [
    [5, [[.035,.560,.72,1,.45],[.836,.522,.76,2,.62],[.42,.486,.44,0,.35],[.144,.593,.73,0,.44],[.556,.561,.65,1,.46]]],
    [10, [[-.048,.35,1.08,0,.88],[.424,.166,.73,2,.65],[.88,.365,.96,0,.86],[.566,.333,.62,2,.65]]],
    [18, [[.109,.147,.82,2,.80],[.27,.083,.42,1,.50],[.754,.144,.86,1,.87],[.96,.23,.75,0,.90]]],
  ],
  arc(a, b, small) {
    const x = small ? .874 : .883, y = small ? .482 : .233, low = small ? .955 : .817;
    return {
      sunX: x - .038 * Math.sin(a), sunY: y + (low - y) * (1 - Math.cos(a)),
      moonX: x + .045 * Math.sin(b), moonY: y + (low - y) * (1 - Math.cos(b)),
    };
  },
});
