import { terrainBrush } from '../pixel-scene/terrain-primitives.ts';

const px = Math.round;

// The silhouettes, foliage, block texture and cottage placement share one seed.
// No sky is painted. Cache one canvas per palette and composite over the sky.
function drawTerrain(ctx, night = false) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, 1600, 900);
  ctx.clip();
  const { rand, select, colors, pick, rect, grad, earth, turf, topsoil, dirt, grass, flower, lantern, tree, cottage } =
    terrainBrush(ctx, night, 171245, {
      turf: [
        '5c9235 6b9e39 77ae3d 83b33e 77ad3a 8bb940 83b73e 90c847 95c746 a3d75a',
        '183e48 16454b 1d5153 1e5a5d 23555a 235d60 266164 2b696b 2e726d 3a827a'],
    });

  // Descending terraces, progressively smaller atmospheric steps towards the lake.
  function cliffs(base,amp,phase,block,stops) {
    const g=grad(base-amp*1.08,626,stops);
    let noise=0,last=base;
    for(let x=-block;x<1600;x+=block) {
      noise=noise*.62+(rand()-.5)*.44;
      const wave=Math.sin(.0094*x+phase)*.59+Math.sin(.0223*x+.8*phase)*.31;
      const y=px((base+amp*(wave+noise-.3*Math.abs(1-x/800)))/16)*16;
      rect(x,y,block+1,632-y,g);
      if(y<last)rect(x,y,block,617-y,select('#426ea817','#11194323'));
      if(rand()>.72)rect(x,y,block,4,select('#e6fafa35','#c1c5ff19'));
      last=y;
    }
  }
  cliffs(480,79,1.3,38,colors('95c4e9 9ecce9 aedaf0','525991 515d98 546697'));
  cliffs(526,72,3.2,32,colors('71a7cf 82b5d7 8ab9cc','374783 394f8c 465883'));
  cliffs(552,47,5.9,24,colors('5795b0 6fa6b7','293c70 2a4c75'));

  for(let x=-20;x<1660;x+=39+rand()*36)tree(x,610+rand()*14,2.6+rand()*3.4,0);
  function bank(x,y,w,h,near) {
    const top=near?select('#77a856','#244e5e'):select('#689868','#285467');
    const face=near?select('#58804a','#1c3a4c'):select('#4d7f71','#1b3e56');
    rect(x,y,w,h,face);rect(x,y,w,14,top);
    for(let i=0;i<w/10;i++) {
      const px=x+rand()*(w-11);
      rect(px,y+rand()*11,9,3,select('#deff9a27','#76d5e224'));
      if(h>20)rect(px,y+14+rand()*(h-20),9,6,'#2431431f');
    }
  }
  bank(0,586,572,43,false);
  bank(572,598,652,31,false);
  bank(1224,580,376,49,false);
  for(const [x,y,u] of [[65,582,5.4],[215,581,5.1],[296,587,3.7],[568,599,5.3],[637,599,3.6],[754,603,4.7],[994,595,6.1],[1158,587,5.1],[1378,591,5.3],[1490,580,6.4]]) tree(x,y,u,1);

  cottage(901,598,4.3);
  cottage(368,589,2.6);

  // Lake. Reflected trees rise at the far shore and break into horizontal pixels.
  rect(0,617,1600,86,grad(617,699,colors('75bcde 5099c4 7dc3ed','274c71 285986 1f416d')));
  for(let i=0;i<58;i++) rect(rand()*1620,617,22+rand()*40,4+rand()*16,select('#2c786548','#0513303c'));
  const ripple=colors('cdf5ff70 b0dcf361 3678b04a fff8cd81','7bbfe064 b5e0ff70 1b35644d 82c3fb57');
  for(let i=0;i<121;i++)rect(rand()*1610,619+rand()*68,6+rand()*49,2+rand()*4,pick(ripple));
  for(let i=0;i<14;i++){
    const w=8+rand()*32,x=913+(rand()-.5)*(36+i*4);
    rect(x-w/2,620+i*5,w,2+rand()*3,select('#f2faff81','#ffc16b8e'));
  }
  bank(0,617,320,77,true);bank(319,649,178,47,true);
  bank(1170,667,432,32,true);bank(1330,630,270,59,true);
  tree(289,640,6.7,1);tree(1309,670,6.6,1);
  ctx.save();ctx.globalAlpha=0;tree(41,614,14.7,2);ctx.restore();tree(1544,623,13.4,2);
  bank(-20,604,145,93,true);bank(125,638,81,59,true);
  bank(1468,615,156,83,true);bank(1400,656,68,49,true);

  // Block-plane texture is identical between palettes, including every grass blade.
  // Opaque base prevents subpixel seams when rendering at nonintegral zoom.
  rect(0,695,1600,205,turf[4]);rect(0,835,1600,65,earth[5]);
  for(let row=0;row<3;row++){
    const offset=[0,37,83,140];
    for(let col=0;col<10;col++)topsoil(col*160,695+offset[row],160,offset[row+1]-offset[row],14,7,pick([-.65,-.3,0,.15,.55]));
  }
  rect(0,695,1600,140,grad(695,835,colors('e1f59232 c8ee590c 58942322','7bcfc638 38799e12 0b23382d')));
  for(let i=0;i<10;i++)dirt(i*160,835,160,66,i%3===1);
  [[157,719,3.5],[310,711,2.5],[552,715,3.2],[735,703,2.4],[941,729,3.8],[388,811,3],[1066,775,4.5],[1315,811,3.5],[1511,782,4]].forEach(v=>grass(...v));
  flower(955,787,5.3,true);flower(1000,767,4.8,false);
  function ledge(x,y,w,h) {
    ctx.save();ctx.translate(x,y);
    rect(0,h+10,w+18,18,'#11352138');
    dirt(0,h,w,230,true);topsoil(0,0,w,h,13,8,.4);
    ctx.save();ctx.transform(.18,-.16,0,1,w,h);
    dirt(0,0,135,240,true);rect(0,0,135,230,'#12162157');
    topsoil(0,-h,135,h,10,8,0);ctx.restore();ctx.restore();
  }
  ctx.save();ctx.globalAlpha=0;ledge(-42,668,130,56);
  flower(19,704,4.9,false);flower(68,703,5.5,true);ctx.restore();
  ctx.save();ctx.translate(1600,0);ctx.scale(-1,1);
  ledge(-28,679,123,63);ctx.restore();
  grass(1575,715,4.4);

  lantern(1537,715,5);
  ctx.restore();
}

export { drawTerrain };
