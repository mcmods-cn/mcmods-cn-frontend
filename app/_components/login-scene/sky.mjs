// The celestial orbit is evaluated from a reversible, normalized phase.
// Elapsed time in ms drives the clouds, ripples, stars and fireflies independently.
function skyMix(a,b,t){
  const c=i=>Math.round(((a>>i)&255)*(1-t)+((b>>i)&255)*t);
  return 'rgb('+c(16)+','+c(8)+','+c(0)+')';
}
function pixelsGlow(c,x,y,r,hue,power){
  if(power<.002)return;
  const g=c.createRadialGradient(x,y,0,x,y,r);
  g.addColorStop(0,'rgba('+hue+','+power+')');
  g.addColorStop(.43,'rgba('+hue+','+power*.45+')');
  g.addColorStop(1,'rgba('+hue+',0)');
  c.fillStyle=g;c.fillRect(x-r,y-r,2*r,2*r);
}
const skyStars=(()=>{
 let seed=58271;
 const rnd=()=>{seed=(seed*16807)%2147483647;return seed/2147483647};
 return Array.from({length:202},(_,i)=>[rnd(),rnd()*.61,.8+rnd()*2.3,rnd()*Math.PI*2,i%13===0]);
})();
const cloudBanks=[
 [[.05,.43,.73,1,.40],[.286,.382,.45,2,.46],[.43,.478,.71,0,.48],[.54,.353,.38,0,.55],[.86,.426,.68,1,.34],[.96,.357,.55,2,.4]],
 [[-.05,.308,.93,0,.77],[.348,.241,.6,2,.87],[.507,.318,.70,1,.68],[.752,.167,.73,2,.82],[.915,.263,.93,1,.8]],
 [[-.032,.164,.93,2,.9],[.314,.126,.51,1,.7],[.436,.393,.78,0,.82],[.688,.266,1,1,.92],[.91,.385,.95,2,.9]]
];
const cloudShapes=[
 [[0,3,21,2],[4,2,13,2],[8,0,6,3]],
 [[0,2,8,2],[5,0,9,4],[14,1,5,3],[19,3,5,1]],
 [[0,2,15,2],[3,0,6,3],[9,1,12,2],[15,3,8,1]]
];
function skyRamp(a,b,x){
 const v=Math.min(1,Math.max(0,(x-a)/(b-a)));
 return v*v*(3-2*v);
}
function duskAmount(p){
 return skyRamp(.065,.396,p)*(1-skyRamp(.405,.657,p));
}
// The sun and moon follow independent arcs. The mountains occlude both
// naturally, so the phase can reverse smoothly even in the middle of a click.
function skyOrbit(p,small){
 const a=Math.min(1,p*2)*Math.PI*.5,b=Math.min(1,(1-p)*2)*Math.PI*.5;
 const x=small?.849:.53,y=small?.395:.221;
 return {
   sunX:x-(small?.362*Math.pow(Math.sin(a),1.5):.063*Math.sin(a)), sunY:y+(.678-y)*(1-Math.cos(a)),
   moonX:small?.485+.364*Math.pow(1-Math.sin(b),1.35):x+.006*Math.sin(b)+.026*Math.sin(2*b),moonY:y+(.66-y)*(1-Math.cos(b))
 };
}
function paintSky(c,w,h,night,ms,small,copy){
 c.save();
 const p=Math.max(0,Math.min(1,night)),tt=ms*.001,K=Math.min(w/1600,h/900)*(small?1.32:1);
 const amber=duskAmount(p),blue=skyRamp(.396,.747,p);
 const dayToDusk=skyRamp(.03,.395,p),toBlue=skyRamp(.397,.617,p),toNight=skyRamp(.598,.978,p);
 const mix=(x,y,u)=>x+(y-x)*u;
 // Blend four palettes continuously: noon, sunlight grazing the ridge,
 // post-sunset violet, then starlight.
 const tint=(a,b,d,e)=>{
   const ch=i=>Math.round(mix(mix(mix(a>>i&255,b>>i&255,dayToDusk),d>>i&255,toBlue),e>>i&255,toNight));
   return 'rgb('+ch(16)+','+ch(8)+','+ch(0)+')';
 };
 const g=c.createLinearGradient(0,0,0,h*.795);
 [
   [0,   0x8dbcf9,0x5469b7,0x101a4c,0x080e2c],
   [.23, 0x9fc8fc,0x9b78ad,0x223776,0x0f1c45],
   [.34, 0xa7cdfe,0xca7f9a,0x34458f,0x122354],
   [.48, 0xb2d4ff,0xfa8c76,0x5953a1,0x162b60],
   [.58, 0xbbdaff,0xff9d57,0x9962a6,0x203470],
   [.70, 0xc6e2ff,0xffdb85,0xf99696,0x2d3f7e],
   [.78, 0xcde7ff,0xffeaad,0xffbd9b,0x354789],
   [1,   0xe4f3ff,0xffe9a3,0xffcdac,0x936898]
 ].forEach(([f,a,b,d,e])=>g.addColorStop(f,tint(a,b,d,e)));
 c.fillStyle=g;c.fillRect(0,0,w,h);
 const orb=skyOrbit(p,small),r=47*K;
 const sunX=orb.sunX*w,sunY=orb.sunY*h,moonX=orb.moonX*w,moonY=orb.moonY*h;
 const sunHigh=1-skyRamp(.448,.50,p),moonHigh=skyRamp(.49,.545,p);
 // A warm pool of afterglow lingers above the lake after the disc has set.
 pixelsGlow(c,sunX,h*.535,r*9.4,'255,157,64',.50*amber);
 pixelsGlow(c,sunX,sunY,r*5.6,'255,235,98',.53*amber);
 const starLight=skyRamp(.39,.812,p);
 if(starLight>0){
   pixelsGlow(c,w*.67,h*.405,w*.35,'92,126,224',starLight*.14);
   for(let i=0;i<skyStars.length;i++){
     if(small&&i%2)continue;
     const [u,v,size,ph,shiny]=skyStars[i],x=Math.round(w*u),y=Math.round(h*v);
     // Leave a clear patch of sky behind the localized heading and caption.
     if(copy && x>copy.left-8 && x<copy.right+8 && y>copy.top-8 && y<copy.bottom+8)continue;
     const q=Math.max(1,Math.round(size*K)),twinkle=.63+.28*Math.sin(tt*(.68+size*.45)+ph);
     const distance=Math.max(Math.abs(x-moonX),Math.abs(y-moonY))/r;
     const intensity=starLight*twinkle*(shiny?1:.86)*skyRamp(1.06,1.65,distance)*skyRamp(.38+v*.38,.74+v*.36,p);
     if(intensity<.003)continue;
     c.globalAlpha=intensity;c.fillStyle=i%5?'#d6efff':'#ffe5a8';
     if(shiny){
       pixelsGlow(c,x,y,10*K,'187,222,255',.47);c.fillStyle='#edfcff';
       c.fillRect(x-2*q,y,q*5,q);c.fillRect(x,y-2*q,q,q*5);
     }else c.fillRect(x,y,q,q);
   }
   c.globalAlpha=1;
 }
 function disk(x,y,radius,moon){
   const strength=moon?moonHigh:sunHigh;
   if(strength<=0)return;
   pixelsGlow(c,x,y,radius*3.8,moon?'158,206,255':'255,250,214',strength*(.28+(moon?.24:0)*amber));
   function box(scale,fill,a){
     c.fillStyle=fill;c.globalAlpha=strength*a;
     c.fillRect(Math.round(x-radius*scale),Math.round(y-radius*scale),Math.round(2*radius*scale),Math.round(2*radius*scale));
   }
   if(moon){
     box(1.58,'#effbff',.07);box(1.29,'#f4fcff',.095);
     box(1,'#c2e4ff',1);box(.78,'#e4f7ff',1);
     const k=2*radius/12;
     c.fillStyle='#86aedb';c.globalAlpha=strength*.5;
     for(const [a,b,d,e] of [[1,5,3,2],[2,4,2,1],[7,2,2,2],[6,9,3,1],[9,7,2,3],[4,8,1,1],[2,2,1,1]])
       c.fillRect(x-radius+a*k,y-radius+b*k,k*d,k*e);
   }else{
     box(1.58,skyMix(0xeffbff,0xffcb72,amber),.22-.13*amber);
     box(1.29,skyMix(0xf4fcff,0xffed8c,amber),.16+.05*amber);
     box(1,skyMix(0xfff9d5,0xfff6a9,amber),1);
     box(.78+.13*amber,skyMix(0xfffef9,0xfffee2,amber),1);
   }
   c.globalAlpha=1;
 }
 disk(sunX,sunY,r*(1-amber*.12),false);
 disk(moonX,moonY,r*(.86+.14*skyRamp(.598,.938,p)),true);
 // Colored, pixel-thick bands of cirrus only visible against the sunset.
 if(amber>0){
   for(let j=0;j<49;j++){
     const y=.269+((j*37)%61)*.0041,span=(23+(j*83)%119)*K;
     const cx=(w*((j*41)%79)/79+tt*(6+j%4)*K)%w;
     c.globalAlpha=amber*(.13+.085*Math.sin(j*63));
     c.fillStyle=j%3===0?'#ffe394':'#f66372';
     for(const X of [cx-w,cx]){
       c.fillRect(X,h*y,span,(3+j%4)*K);c.fillRect(X+span*.35,h*y-3*K,span*.45,3*K);
     }
   }
   c.globalAlpha=1;
 }
 // All three layers share the same wind clock, even during reversals.
 for(let i=0;i<3;i++){
   const speed=[7,16,29][i]*Math.max(.4,K);
   for(const [u,v,q,which,alpha] of cloudBanks[i]){
     const k=Math.max(2,10*q*K),y=h*v;
     const low=v>.32;
     const top=tint(0xffffff,low?0xffba83:0xef9aa1,0x7f74bb,0x6b83b9);
     const base=tint(0xe1efff,low?0xffeb90:0xffc297,0xcd89b6,0x42598e);
     const edge=tint(0xf6fbff,0xffc5b1,0xa489d8,0x8597c5);
     let px=(u*w+tt*speed)%w;
     if(px<0)px+=w;
     for(const x of [px-w,px]){
       if(x+26*k<0||x>w)continue;
       const pattern=cloudShapes[which];
       c.save();c.translate(x,Math.round(y));c.scale(k,k);
       c.globalAlpha=alpha*(1-.51*blue-.16*amber);
       const shape=(dy,fill)=>{
         c.fillStyle=fill;c.beginPath();
         for(const [a,b,l,z] of pattern)c.rect(a,b+dy,l,z);
         c.fill();
       };
       shape(1.1,base);shape(0,top);
       c.fillStyle=edge;c.globalAlpha=alpha*(.62-.23*blue);
       for(const [a,b,l] of pattern)if(b===0)c.fillRect(a,b,l,.36);
       c.restore();
     }
   }
 }
 c.restore();
}
function paintReflection(c,w,h,phase,ms,small){
 const warm=duskAmount(phase);
 const moon=skyRamp(.528,.661,phase)*(1-skyRamp(.698,.997,phase));
 const orbit=skyOrbit(phase,small);
 if(Math.max(warm,moon)<.002)return;
 c.save();c.scale(w/1600,h/900);
 // The water spans y=617..694, with a small headland at either end.
 c.beginPath();c.rect(498,617,672,77);c.clip();
 function gleam(u,power,cold){
   if(power<.002)return;
   const x=1600*u;
   pixelsGlow(c,x,640,155,cold?'139,193,255':'255,145,59',power*.53);
   for(let i=0;i<31;i++){
     const j=i%11,sec=ms/1000,ph=i*2.45;
     const a=x+Math.sin(ph*(i<11?.54:1))*(i<11?13:72)+Math.sin(sec*1.66+ph)*10;
     const len=(i<11?31:8)+14*(1+Math.sin(sec*2+ph*.63));
     c.fillStyle=cold?(i%2?'#9ed0fc':'#d9f0ff'):(i%2?'#ffb058':'#fff09a');
     c.globalAlpha=power*(i<11?.89:.53)*(.86+.14*Math.sin(sec*2.4+ph));
     c.fillRect(Math.round(a-len*.5),620+j*7+i%3,Math.round(len),i<11?4:3);
   }
   c.globalAlpha=1;
 }
 gleam(orbit.sunX,warm*skyRamp(.11,.365,phase),false);
 gleam(orbit.moonX,moon*.6,true);
 c.restore();
}
function nightLights(c,w,h,night,ms){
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

export { paintSky, paintReflection, nightLights, pixelsGlow, skyOrbit, skyRamp, duskAmount };
