// Custom 120 x 42 pixel lettering. The doubled grid lets edges retain a half-pixel bevel.
function drawDigits(ctx, x, y, w, night = false) {
  const W=240,H=84;
  if(!drawDigits.sprite){
    const canvas=new Uint8Array(W*H);
    const paint=(x,y,c)=>{if(x>=0&&y>=0&&x<W&&y<H)canvas[y*W+x]=c};
    const patch=(x,y,a,b,c)=>{for(let i=0;i<a;i++)for(let j=0;j<b;j++)paint(x+i,y+j,c)};
    function letter(x,y,round,cracks){
      const shape=new Uint8Array(62*65);
      function at(i,j){return i>=0&&j>=0&&i<62&&j<65&&shape[i+j*62]}
      function slab(x,y,a,b,v=1){for(let j=y;j<y+b;j++)shape.fill(v,j*62+x,j*62+x+a)}
      if(round){
        slab(0,6,62,53);slab(6,0,50,65);
        slab(20,15,22,35,0);
      }else{
        slab(0,0,18,50);slab(31,0,20,65);slab(0,35,62,15);
      }
      // Outline, extruded body and the cut surfaces inside the counter.
      for(let j=-3;j<76;j++)for(let i=-3;i<65;i++){
        let c=0;
        for(let k=-3;k<=11;k++)if(at(i,j-k)||at(i-3,j-k)||at(i+3,j-k)){c=1;break}
        for(let k=8;k>=1;k--)if(at(i,j-k)){
          c=k<=2?5:(!at(i+2,j-k)?2:!at(i-2,j-k)?6:k>6?3:4);
        }
        if(at(i,j)){
          c=11;
          if(!at(i,j+1)||!at(i+1,j))c=7;
          else if(!at(i,j+3)||!at(i+3,j))c=8;
          else if(!at(i,j+5)||!at(i+5,j))c=9;
          else if(!at(i,j-3)||!at(i-2,j))c=13;
          else if(!at(i,j-5)||!at(i-4,j))c=12;
        }
        if(c)paint(x+i,y+j,c);
      }
      function chip(i,j,a,b,c){
        for(let xx=i;xx<i+a;xx++)for(let yy=j;yy<j+b;yy++)if(at(xx,yy))paint(x+xx,y+yy,c);
      }
      for(const [i,j,a,b,c] of cracks)chip(i,j,a,b,c);
    }
    letter(16,5,false,[
      [3,10,6,4,10],[9,14,3,4,10],[5,25,4,3,13],[40,5,6,4,10],
      [32,25,3,4,8],[35,29,2,3,9],[28,36,7,3,10],[22,39,6,4,10],
      [46,54,3,4,9],[36,56,4,4,10],[9,46,2,4,6],[11,43,2,4,8],[13,42,3,2,9]
    ]);
    letter(89,5,true,[
      [14,0,3,5,6],[17,5,3,4,8],[20,8,4,2,9],[14,9,3,3,10],[6,14,5,5,10],
      [32,4,5,3,13],[43,7,5,4,10],[52,17,6,5,10],[49,22,3,3,10],
      [4,34,6,3,10],[9,37,4,4,10],[12,45,4,3,13],[47,46,4,5,10],
      [54,46,8,3,8],[50,49,5,2,9],[37,55,7,4,10],[34,59,3,2,9],
      [25,61,3,4,6],[23,59,3,3,8],[18,59,5,2,9]
    ]);
    letter(162,5,false,[
      [7,5,6,4,10],[3,20,5,4,10],[4,24,8,3,10],[36,12,4,4,13],
      [45,0,3,5,6],[42,5,3,3,8],[39,8,4,2,9],[47,26,4,4,8],
      [38,30,6,4,10],[17,38,4,4,10],[21,41,7,3,10],[5,44,3,3,13],
      [52,41,6,4,10],[36,53,5,3,10],[39,56,6,3,10]
    ]);
    function star(cx,cy,a){
      for(let i=-a;i<=a;i++)for(let j=-a;j<=a;j++){
        const r=Math.abs(i)+Math.abs(j);
        if(r<=a*.65||r<=a&&(i===0||j===0))paint(cx+i,cy+j,r<a*.26?15:14);
      }
    }
    star(6,27,6);star(232,15,6);star(166,72,4);
    patch(4,45,4,4,16);patch(23,73,4,4,14);patch(32,67,3,3,16);
    patch(228,32,3,3,16);patch(235,64,4,4,14);
    // Merge adjacent strokes both horizontally and vertically.
    const spans=[],last=new Map();
    for(let j=0;j<H;j++)for(let i=0;i<W;){
      const c=canvas[i+j*W];let end=i+1;
      while(end<W&&canvas[end+j*W]===c)end++;
      if(c){
        const key=(i*W+end)*20+c,previous=last.get(key);
        if(previous&&previous[4]===j)previous[4]++;
        else{
          const stroke=[i,j,end,c,j+1];
          spans.push(stroke);last.set(key,stroke);
        }
      }
      i=end;
    }
    drawDigits.sprite=spans;
  }
  const color=['','#181328','#2d2048','#403263','#594782','#745ba2','#8875a9','#9f94bf','#c7bddc','#ded8ed','#e4e1ed','#f5f4f6','#fffdfa','#ffffff',
    night?'#eb9bff':'#8742c8',night?'#fff4ff':'#fbecff',night?'#bd7fea':'#b378db'];
  ctx.save();
  // Snap to physical pixels and avoid seams at fractional browser zoom.
  const m=ctx.getTransform();
  let sx=w/W,sy=sx;
  if(m.b===0&&m.c===0){
    x=m.a*x+m.e;y=m.d*y+m.f;sx*=m.a;sy*=m.d;
    ctx.setTransform(1,0,0,1,0,0);
  }
  for(const [i,j,end,c,b] of drawDigits.sprite){
    const l=Math.round(x+i*sx),t=Math.round(y+j*sy);
    ctx.fillStyle=color[c];ctx.fillRect(l,t,Math.round(x+end*sx)-l,Math.round(y+b*sy)-t);
  }
  ctx.restore();
}

export { drawDigits };
