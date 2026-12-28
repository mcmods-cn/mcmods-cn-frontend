// The silhouettes, foliage, block texture and cottage placement share one seed.
// No sky is painted. Cache one canvas per palette and composite over the sky.
function drawMeadow(ctx, night = false) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, 1600, 900);
  ctx.clip();
  let seed = 556087;
  function rand() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  const select = (sun, moon) => night ? moon : sun;
  const colors = (a,b) => select(a,b).split(' ').map(h => '#'+h);
  const pick = a => a[Math.floor(rand()*a.length)];
  const px = Math.round;
  function rect(x,y,w,h,c) {
    ctx.fillStyle = c;
    ctx.fillRect(px(x),px(y),px(x+w)-px(x),px(y+h)-px(y));
  }
  function grad(top, bottom, stops) {
    const g = ctx.createLinearGradient(0,top,0,bottom);
    stops.forEach((c,i) => g.addColorStop(i/(stops.length-1),c));
    return g;
  }
  function light(x,y,r,color) {
    const g = ctx.createRadialGradient(x,y,1,x,y,r);
    g.addColorStop(0,color); g.addColorStop(1,color.slice(0,7)+'00');
    rect(x-r,y-r,2*r,2*r,g);
  }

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

  const woods=[
    colors('74b6ad 76bdb4 7dbfb4 81c7bb 91d0bc','1c3c68 224571 24486e 2b4f75 335878'),
    colors('508f7b 559e81 66ad87 6db78e 87c88c','153354 1a3c5b 1e4261 23516a 286078'),
    colors('30684d 377d4f 448e51 51a052 6bb156','122343 142c4e 173b57 21485f 2e626e'),
    colors('215137 2b6939 368038 4a9835 67ab36 85c244 9bd44d','101f3b 112942 18374f 1b485b 1f5963 296970 358081')
  ];
  function oak(x,y,s,i){
    const palette=woods[i],level=(v)=>palette[Math.max(0,Math.min(palette.length-1,Math.floor(v)))];
    function r(a,b,w,h,v){rect(x+a*s,y+b*s,w*s,h*s,v)}
    if(i<2)r(-1.1,-10,2.2,10,level(0));
    else {
      const bark=colors('473826 5a472f 654d32 72583b 886849','14162d 1f243d 24283e 272d46 353b53');
      for(let a=0;a<8;a++)for(let b=0;b<9;b++){
        r(-1.5+.375*a,-11+1.25*b,.375,1.25,bark[px(rand()*2)+(a<4?1:a<6?2:0)]);
      }
      r(-1.5,-10,3,4,'#091b3750');
    }
    function leaves(a,b,w,h,t){
      r(a,b,w,h,level(t));
      if(i>1) {
        const cut=i===2?1:.5;
        for(let u=0;u<w;u+=cut)for(let v=0;v<h;v+=cut){
          const shine=(u>=w-2?-1.2:0)+(v<cut?.9:0)-(v>=h-cut?1:0);
          r(a+u,b+v,cut,cut,level(t+shine+(rand()-.25)*2.8));
          if(i===3&&rand()<.22)r(a+u,b+v,cut/2,cut/2,level(t+shine+(rand()-.4)*4));
        }
      }
      r(a,b,w,.42,select('#c6ea8038','#91e9ef22'));
      r(a+w*.74,b,w*.26,h,'#0b214023');
      r(a,b+h-.7,w,.7,'#0b214032');
    }
    leaves(-4,-18,8,5,3);
    leaves(-8,-14,16,7,1);
    if(i>1){
      leaves(-8,-14,5,4,2);
      leaves(-4,-14,8,6,3);
      leaves(4,-14,4,5,2);
    }
  }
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
  // A tiny wood-and-stone cottage with steep stepped roof and warm windows.
  function cottage(cx,base,u) {
    const p=colors('826053 986e5c ba8a6d bda287 807367 6499ab f9d9a9 7d5344','221f3b 372a46 68435d 59445b 363654 a76148 ffc16a 241f36');
    function block(x,y,w,h,c){rect(cx+(x-13)*u,base+(y-19)*u,w*u,h*u,p[c]);}
    block(2,8,21,11,3);block(13,8,10,11,1);
    block(19,1,3,8,4);block(18,1,5,1,0);
    block(1,17,23,2,4);
    for(let i=0;i<6;i++) {
      block(6-i,2+i,13+i*2,1,1);
      block(6-i,2+i,2+2*i,1,3);
      block(6-i,2+i,2,1,0);block(6+i,2+i,2,1,0);
      block(11+i,2+i,6,1,2);
    }
    block(0,8,25,1,0); block(2,9,21,1,7);
    block(2,9,1,8,0);block(12,9,1,8,0);block(22,9,1,8,0);
    block(6,12,3,6,0);block(6,5,2,2,6);
    for(let x of [14,18]) {
      block(x,11,3,4,5);block(x,11,2,3,6);
    }
    if(night)light(cx+3*u,base-7*u,u*9,'#ffb13c73');
  }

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

  const turf=colors(
    '599632 64a838 75b838 7cbf3c 89c641 91ca43 98ce46 9dd34d aadb53 bde56a',
    '1d3750 1d404f 204854 224e5b 275660 2a5a64 2c6066 31666b 387273 488779');
  const earth=colors('754f39 865c40 906141 815337 a1704b 966546 865638 775037 674633 947668','2b263c 373044 413349 362d42 4d3b53 43324b 352b41 30273b 282437 483c51');
  const fringe=colors('639633 649a38 689c32 73aa3a 538530 5a902b','17404a 20464c 19464b 245253 123a43 183e4b');
  function topsoil(x,y,w,h,cols,rows,variant){
    const dx=w/cols,dy=h/rows;
    for(let i=0;i<cols;i++) {
      let t=rand();
      for(let j=0;j<rows;j++){
        t=t*.36+rand()*.64;
        const k=Math.max(0,Math.min(9,Math.floor(10*t+variant)));
        rect(x+i*dx,y+j*dy,dx,dy,turf[k]);
        if(rand()>.67)rect(x+i*dx,y+j*dy,dx*.53,dy*.52,rand()>.5?select('#d3ee824a','#94e9e02c'):select('#467c3140','#062d3d36'));
      }
    }
  }
  function dirt(x,y,w,h,variant){
    const k=w/16;
    for(let i=0;i<16;i++) {
      const left=x+i*k,thick=pick([1,2,2,3,3,3,4]);
      for(let j=0;j<Math.ceil(h/k);j++){
        rect(left,y+j*k,k,k,j<thick?pick(fringe):pick(earth));
        if(rand()>.72)rect(left,y+(j+.5)*k,k*.5,k*.5,select('#512d241f','#11082d22'));
      }
      rect(left,y,k,k*.45,select('#a1d55054','#54ccc133'));
      rect(left,y+thick*k,k,k*.59,select('#41312550','#12142e60'));
      if(rand()<.33)rect(left,y+(thick-1)*k,k*.5,k,pick(earth));
    }
    rect(x,y,w,h,grad(y,y+h,colors('43382008 42291622 2c1e1a37','1217330f 14172e1c 13122f3f')));
    rect(x,y,w,h,variant?'#09123412':'#f8a97a04');
    rect(x,y,2,h,'#10152121');
  }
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
  function shade(x,y,w){
    rect(x-w/2,y-4,w,8,select('#30551943','#04182865'));
    rect(x-w/3,y-7,w*.68,9,select('#30551940','#04182848'));
  }
  const blades=colors('5a921f 467427 456f23 639e28 91c532 538522 80b62e a8d646 99c73b','2b6562 164443 153949 30796a 35917d 164447 358578 58ae97 459c86');
  function grass(x,y,k) {
    shade(x,y,8*k);
    [[-3,-5,1,3],[-2,-4,1,3],[-1,-3,2,3],[-1,-6,1,4],[0,-7,1,5],[1,-4,1,3],[2,-5,1,3],[3,-5,1,2],[-4,-6,1,3]].forEach(([a,b,w,h],i)=>rect(x+a*k,y+b*k,w*k,h*k,blades[i]));
  }
  function flower(x,y,k,red){
    const base=colors('000000 386729 4d8726 79ac2a a0c93a','000000 144346 237262 37877b 469887');
    const p=base.concat(red?colors('aa2519 e53a27 ff5139 ffb26e','8b2a54 b83653 e15c62 f59475'):colors('e8860d ffb411 ffdc35 fff291','b75e36 e68f3b f7c55a fcec9f'));
    shade(x,y,k*9);
    const pattern=['078000870','077878870','067777760','006666500','000555000','000020000','044020440','033420340','003223300','003212200','000110000','000010000'];
    pattern.forEach((row,j)=>[...row].forEach((v,i)=>{if(+v)rect(x+(i-4.5)*k,y+(j-12)*k,k,k,p[+v]);}));
  }
  [[49,728,3],[105,744,4.3],[218,708,3.4],[301,781,4.5],[482,738,2.7],[659,802,3.3],[713,707,2.1],[837,744,3.2],[1010,821,4.1],[1119,798,2.7],[1274,717,2.5],[1366,797,3.7],[1528,730,3.9],[1573,790,5.7]].forEach(v=>grass(...v));
  flower(125,801,6.3,true);flower(196,783,4.9,false);
  flower(400,718,2.2,false);flower(745,760,3.3,true);
  flower(1392,748,4.4,false);flower(1464,791,6.1,true);
  ctx.restore();
}


export { drawMeadow };
