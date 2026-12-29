import { terrainBrush } from '../pixel-scene/terrain-primitives.ts';

const px = Math.round;

// The silhouettes, foliage, block texture and cottage placement share one seed.
// No sky is painted. Cache one canvas per palette and composite over the sky.
function drawMeadow(ctx, night = false) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, 1600, 900);
  ctx.clip();
  const { rand, select, colors, pick, rect, grad, turf, topsoil, dirt, grass, flower, oak, woods, cottage } =
    terrainBrush(ctx, night, 556087, {
      turf: [
        '599632 64a838 75b838 7cbf3c 89c641 91ca43 98ce46 9dd34d aadb53 bde56a',
        '1d3750 1d404f 204854 224e5b 275660 2a5a64 2c6066 31666b 387273 488779'],
      poppy: 'aa2519 e53a27 ff5139 ffb26e',
    });

  // Block ridges frame the sides. The centre opens into a bright valley.
  function ridge(heights,unit,swatch) {
    const color=grad(456,688,swatch);
    let k=1;
    for(let x=0;x<1600;x+=unit) {
      if(x>=heights[k][0])k++;
      const [x0,y0]=heights[k-1],[x1,y1]=heights[k];
      const y=px((y0+(y1-y0)*(x-x0)/(x1-x0)+(rand()-.45)*11)/8)*8;
      rect(x,y,unit,702-y,color);
      if(rand()<.33)rect(x,y,unit,695-y,select('#518aa110','#0a153017'));
      if(rand()<.48)rect(x,y,unit,3,select('#edfffc42','#b3effc1a'));
    }
  }
  ridge([[0,536],[80,567],[160,633],[280,655],[365,627],[504,642],[694,632],[773,628],[855,565],[895,561],[966,605],[1067,575],[1175,589],[1293,495],[1339,531],[1409,465],[1554,554],[1630,501]],24,colors('a0d4ea cdebf3 dbf7fa','363d77 4a5485 626ea6'));
  ridge([[0,611],[150,632],[352,645],[529,656],[639,641],[769,654],[916,602],[995,622],[1117,588],[1153,612],[1265,577],[1366,542],[1456,593],[1630,516]],20,colors('7ebdd6 99d1e2 bce7ed','252e62 344678 415785'));
  ridge([[0,576],[191,654],[523,670],[799,648],[881,632],[1042,649],[1204,611],[1272,627],[1473,562],[1630,594]],16,colors('67b2bc 7cc3c6 91d1d1','162c53 1d3861 315781'));

  for(let x=-10;x<1620;x+=12+rand()*15){
    const edge=Math.max(0,Math.abs(x-600)-210);
    oak(x,657+rand()*8-edge*.061, .7+rand()*.65+Math.max(0,x-760)*.0014,0);
  }
  function terrace(x,y,w,h,depth){
    const p=woods[depth],edge=depth+2;
    rect(x,y,w,h,p[0]);
    rect(x,y,w,edge,p[depth<3?4:5]);
    for(let k=0;k<w/6;k++) {
      const ww=3+rand()*5;
      rect(x+rand()*(w-ww),y+rand()*edge,ww,2,pick(p));
      rect(x+rand()*(w-ww),y+edge+rand()*(h-edge-3),ww,3,select('#1a48491e','#06183933'));
    }
  }
  terrace(0,650,585,31,1);terrace(585,655,459,22,1);
  terrace(1044,646,556,29,1);
  for(let x=-10;x<1628;x+=25+rand()*24){
    const e=Math.max(0,Math.abs(x-500)-263);
    oak(x,654+rand()*7-e*.032,1+rand()*.68+(x>810?rand()*1.9:0),1);
  }
  terrace(0,651,309,29,2);terrace(309,658,217,20,2);
  terrace(836,646,270,31,2);terrace(1106,635,494,44,2);
  for(const [x,y,s] of [[25,650,5.3],[98,654,3.5],[141,656,2.2],[287,655,1.7],[411,660,1.5],[452,659,1.7],[850,651,2.7],[924,647,2.8],[1094,650,4.5],[1247,640,3.9],[1314,638,4.6],[1421,638,2.9],[1498,638,4.6]])oak(x,y,s,2);

  cottage(1372,638,3.25);
  // Narrow lake with staggered terraced inlets.
  rect(0,664,1600,50,grad(664,699,colors('58afcf 7ed4e9 81ddf4','263e71 2f5784 447d9b')));
  for(let i=0;i<95;i++)rect(rand()*1600,665,13+rand()*30,2+rand()*8,select('#32687341','#10275057'));
  const ripple=colors('d5fcff99 cceffa8a 3c84b443 fffcd9bb','82cafa6c c6eafe70 222c6047 8acbf966');
  for(let i=0;i<115;i++)rect(rand()*1600,665+rand()*30,6+rand()*37,1+rand()*3,pick(ripple));
  for(let i=0;i<12;i++)rect(1357+rand()*35,665+3*i,6+rand()*19,2,select('#eafafd88','#fca849a1'));
  terrace(0,645,214,65,2);terrace(214,662,90,40,2);
  terrace(304,677,142,35,1);terrace(767,678,161,26,2);terrace(928,669,97,39,2);
  terrace(1025,682,153,30,2);terrace(1440,631,166,68,2);terrace(1382,672,92,27,1);
  terrace(0,665,105,38,3);terrace(1504,662,96,43,3);
  oak(36,657,6.8,2);oak(181,661,2.4,2);
  oak(1475,647,5.3,2);oak(1571,670,11.5,3);
  oak(-16,682,9.7,3);

  // The texture scale increases toward the viewer.
  rect(0,692,1600,208,turf[4]);
  for(let row=0;row<3;row++){
    const offsets=[0,32,84,154];
    for(let col=0;col<10;col++)topsoil(col*160,692+offsets[row],160,offsets[row+1]-offsets[row],16-row*2,8,pick([-.45,0,.5]));
  }
  rect(0,692,1600,154,grad(692,846,colors('f1fc9c6f e4f17525 69a51f21','7adac637 285b8b0e 1920502c')));
  for(let i=0;i<10;i++)dirt(i*160,846,160,55,i%4===1);
  // Cool patches anchor the nearest trees to the grass.
  for(let x=0;x<1600;x+=13)for(let y=692;y<846;y+=7){
    const rim=Math.max(0,1-Math.min(x,1600-x)/265-(y-692)/190);
    if(rim>.01) {
      ctx.globalAlpha=(
        .10+rand()*.3)*Math.sqrt(rim);
      rect(x,y,13,7,select('#204b31','#091330'));
      ctx.globalAlpha=1;
    }
  }
  [[49,728,3],[105,744,4.3],[218,708,3.4],[301,781,4.5],[482,738,2.7],[659,802,3.3],[713,707,2.1],[837,744,3.2],[1010,821,4.1],[1119,798,2.7],[1274,717,2.5],[1366,797,3.7],[1528,730,3.9],[1573,790,5.7]].forEach(v=>grass(...v));
  flower(125,801,6.3,true);flower(196,783,4.9,false);
  flower(400,718,2.2,false);flower(745,760,3.3,true);
  flower(1392,748,4.4,false);flower(1464,791,6.1,true);
  ctx.restore();
}

export { drawMeadow };
