// One cached foreground oak, in the same 1600 × 900 coordinates as the terrain.
// The trunk, leaves and dappled cast shadow line up across both palettes.
function drawOak(ctx, night=false) {
  ctx.save();
  let seed=291717;
  function rnd(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296}
  const pick=(day,dark)=>night?dark:day;
  const swatches=(day,dark)=>pick(day,dark).split(' ').map(v=>'#'+v);
  function rect(x,y,w,h,col){
    ctx.fillStyle=col;
    ctx.fillRect(Math.round(x),Math.round(y),Math.round(x+w)-Math.round(x),Math.round(y+h)-Math.round(y));
  }
  function tone(p,i){return p[Math.max(0,Math.min(p.length-1,Math.round(i)))]}
  // The patch on the grass is widest near the feet. Elliptical gaps and cutouts
  // leave islands of the existing ground texture visible between leaf shadows.
  const umbra=swatches('102c3c80 10303998 0a2e36ac 0a2b34c4 092f35ce 09323ac9','07092a38 050b2c50 050a255d 090f2c70 060a2776 070c2e83');
  const tiles=Array.from({length:40},()=>Array.from({length:23},rnd));
  function n(x,y){
    const u=x|0,v=y|0,fx=x-u,fy=y-v;
    return (1-fy)*((1-fx)*tiles[u][v]+fx*tiles[u+1][v])+fy*((1-fx)*tiles[u][v+1]+fx*tiles[u+1][v+1]);
  }
  for(let x=0;x<330;x+=6)for(let y=695;y<835;y+=4){
    const dx=(x-135)/181,dy=(y-765)/87;
    const edge=1-dx*dx-dy*dy;
    const leaves=n(x/22,(y-695)/11)*.48+n(x/10,(y-695)/7)*.34+rnd()*.18;
    const solid=x<265&&y>724&&y<792;
    const a=edge*.62+leaves-.53;
    if(a<0 || (!solid&&leaves<.27))continue;
    const k=solid?Math.max(1.5,leaves*7):Math.min(5,a*11+leaves*3-2);
    rect(x,y,6,4,tone(umbra,k));
    if(rnd()<.10)rect(x,y,3,2,pick('#b6f66231','#62bad624'));
  }
  // Occlusion at the base of the trunk, beneath the low foreground flowers.
  for(let k=0;k<4;k++)rect(k*6,718+k*4,148-18*k,40-8*k,pick('#09222a45','#05092347'));
  const bark=swatches(
    '211914 302417 3d2c1b 493520 564028 614930 705336 805f3d 916f4a a28153 ba995f',
    '101125 181928 1c2030 232736 272d3e 30374a 384154 424e61 4a596f 526680 687f98');
  const leaf=swatches(
    '0e2816 163719 20481b 29591f 346523 42762a 4c832f 599033 649d37 79ae3b 8cbf49 a1ce53',
    '07182d 0a2234 0d2e3e 103847 14444e 185155 1c5a5b 236565 2c7370 32807a 438f80 589f89');
  // Repeat the same 16 texel wide oak grain on the four superposed logs.
  const grain=[3,6,6,4,3,5,7,5,4,5,2,4,7,6,4,5];
  const strips=grain.map(k=>{
    const row=[];
    while(row.length<16){
      let run=2+Math.floor(rnd()*7),t=k+Math.floor(rnd()*4)-2;
      while(run-->0)row.push(t+(rnd()<.22?1:0));
    }
    return row;
  });
  for(let side=0;side<=1;side++){
    const left=11+80*side,span=side?23:80;
    for(let u=0;u<16;u++){
      const x=left+span*u/16, tex=strips[(u+side*7)%16];
      for(let v=0;v<80;v++){
        const y=747-(v+1)*5-(side?u*.69:0);
        const shade=y<410?-2.1:y<474?-1:y>715?-.75:0;
        rect(x,y,span/16,5,tone(bark,tex[v%16]+side*1.9+shade));
      }
    }
  }
  // Leaf cubes seen from below. Each facet projects a 16 by 16 pixel tile
  // onto its own axes. Tiny leaf gaps show the deeper, cooler crown.
  function plane(x,y,ux,uy,vx,vy,light,open){
    ctx.save();ctx.transform(ux/16,uy/16,vx/16,vy/16,x,y);
    const clusters=Array.from({length:64},()=>rnd());
    for(let i=0;i<16;i++)for(let j=0;j<16;j++){
      const d=clusters[(i>>1)+8*(j>>1)],r=rnd();
      let b=light+(d-.5)*3+(r-.48)*4.6;
      if(r<.12){if(open&&rnd()<.5)continue;b=light-4.4}
      if(r>.92)b+=.9;
      ctx.fillStyle=tone(leaf,b);ctx.fillRect(i-.055,j-.055,1.14,1.14);
    }
    ctx.restore();
  }
  function cube(x,y,k,top=false){
    const w=96,h=91,d=28,r=14,l=-4;
    plane(x,y+h,w,l,d,r,k-3.5,true);
    plane(x+w,y+l,d,r,0,h,k+1.7,true);
    plane(x,y,w,l,0,h,k,top);
  }
  // A smaller upper tier and a five-block-wide lower tier extend offscreen
  // to the left. Missing corner blocks preserve the stepped shape.
  cube(67,140,6.7,true);
  cube(-29,144,5.9,true);
  cube(202,255,5.1,true);
  cube(202,346,3.8,true);
  cube(106,259,4.7);
  cube(106,350,3.5);
  cube(174,241,6.5,true);
  cube(174,332,5.1);
  cube(78,245,5.4);
  cube(78,336,4.0);
  cube(-18,249,4.5);
  cube(-18,340,3.3);
  cube(50,231,6.0,true);
  cube(50,322,5.2,true);
  cube(-46,235,5.7,true);
  cube(-46,326,4.8,true);
  // Two foreground flowers retain their positions relative to the oak when scaled.
  const p=swatches('000000 183527 27552a 46852e 75a83d 8ac649 9aca51','000000 08182a 123041 1a4950 247069 388c86 479e94');
  function bloom(x,y,k,red){
    const a=p.slice(0,5).concat(red?swatches('b3261a e3402b ff5d36 ffa554','842143 ae3150 e6525e ff8471'):swatches('de7a0b f6ab1b ffda33 fff48a','9c522a d18535 fbbd53 ffec8a'));
    const rows=['078000870','077878870','067777760','006666500','000555000','000020000','044020440','033420340','003223300','003212200','000110000','000010000'];
    rect(x-4*k,y-3,8*k,6,'#0b172d47');
    rows.forEach((row,j)=>[...row].forEach((digit,i)=>{if(+digit)rect(x+(i-4.5)*k,y+(j-12)*k,k,k,a[+digit]);}));
  }
  for(let i=0;i<24;i++){
    const x=Math.floor(rnd()*29)*5,top=739+Math.floor(rnd()*5)*4,h=5+Math.floor(rnd()*5)*5;
    rect(x,top-h,5,h,p[1+Math.floor(rnd()*3)]);rect(x,top-h,5,5,p[2+Math.floor(rnd()*3)]);
  }
  bloom(20,746,5,false);bloom(69,743,5.4,true);
  ctx.restore();
}

export { drawOak };
