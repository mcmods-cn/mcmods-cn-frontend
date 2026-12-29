import { createSky, pixelsGlow } from "../pixel-scene/sky-primitives.ts";

export const { paintSky, skyOrbit } = createSky({
  radius: 47, smallScale: 1.32,
  palette: [
    [0x8dbcf9, 0x080e2c], [0x9fc8fc, 0x0f1c45], [0xa7cdfe, 0x122354], [0xb2d4ff, 0x162b60],
    [0xbbdaff, 0x203470], [0xc6e2ff, 0x2d3f7e], [0xcde7ff, 0x354789], [0xe4f3ff, 0x936898],
  ],
  layers: [
    [7, [[.05,.43,.73,1,.40],[.286,.382,.45,2,.46],[.43,.478,.71,0,.48],[.54,.353,.38,0,.55],[.86,.426,.68,1,.34],[.96,.357,.55,2,.4]]],
    [16, [[-.05,.308,.93,0,.77],[.348,.241,.6,2,.87],[.507,.318,.70,1,.68],[.752,.167,.73,2,.82],[.915,.263,.93,1,.8]]],
    [29, [[-.032,.164,.93,2,.9],[.314,.126,.51,1,.7],[.436,.393,.78,0,.82],[.688,.266,1,1,.92],[.91,.385,.95,2,.9]]],
  ],
  arc(a, b, small) {
    const x = small ? .849 : .53, y = small ? .395 : .221;
    return {
      sunX: x - (small ? .362 * Math.pow(Math.sin(a), 1.5) : .063 * Math.sin(a)),
      sunY: y + (.678 - y) * (1 - Math.cos(a)),
      moonX: small ? .485 + .364 * Math.pow(1 - Math.sin(b), 1.35) : x + .006 * Math.sin(b) + .026 * Math.sin(2 * b),
      moonY: y + (.66 - y) * (1 - Math.cos(b)),
    };
  },
});

export function nightLights(c,w,h,night,ms){
 if(night<.01)return;
 c.save();c.scale(w/1600,h/900);
 for(let i=1;i<=30;i++){
   const t=ms*.001,p=i*1.713,tick=t*(.63+i%4*.28)+p;
   const x=(i*443%1599)+Math.sin(t*.7+p)*11,y=548+(i*53)%241+Math.sin(t*.874+p)*9;
   const q=night*Math.pow((Math.sin(tick)+1)*.5,2);
   if(q<.025)continue;
   pixelsGlow(c,x,y,14,'248,235,128',.53*q);c.fillStyle='rgba(255,248,158,'+q+')';c.fillRect(x-2,y-2,4,4);
 }
 c.restore();
}
