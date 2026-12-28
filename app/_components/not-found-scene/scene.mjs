import { paintSky } from './sky.mjs';
import { paintReflection, pixelsGlow, skyRamp, duskAmount, duskOverlay } from '../pixel-scene/sky-primitives.ts';
import { drawMeadow } from './meadow.mjs';
import { drawDigits } from './digits.mjs';
import { drawSeeker } from './seeker.mjs';
function layout(w,h){
  const tall=h>w*.905||w<=720&&h>w*.83;
  const skyH=h;
  const u=tall?Math.min(1.08,Math.max(.8,Math.min(w/450,h/800))):Math.min(w/1530,h/855);
  const fieldH=tall?h*.645:h;
  const fieldW=tall?Math.max(w,Math.min(fieldH*1.6,w*1.48)):w;
  const fieldX=tall?(w-fieldW)*.5:0;
  const feet=h-fieldH*155/900;
  const dw=tall?Math.min(.694*w,303*u):540*u;
  const compact=tall?0:Math.min(1,Math.max(0,(690-w)/105));
  const cx=tall?w/2:Math.max((.286-.015*compact)*w,w*.5-343*u);
  const top=tall?Math.max(54,Math.min(h*.089,112*u)):Math.max(26,Math.min(h*.44-221*u,h*.70-443*u));
  const title=top+dw*.35+(tall?4:17)*u;
  const sub=title+(tall?47:71)*u;
  const actions=sub+(tall?54:79)*u;
  const headerH=tall?39*u:Math.max(33,43*u);
  const headerY=tall?21*u:Math.max(15,37*u);
  const side=tall?Math.max(16,.059*w):.0625*w;
  const scale=tall?Math.min((feet-actions-78*u)/484,w/525):Math.min(h*.00132,w*.000766);
  const axis=tall?w/2+96*scale:Math.min(w*.744,w*.5+404*u)+.022*w*compact;
  const headline=tall?32*u:Math.max(20,50*u);
  const blurb=tall?Math.min(w*.041,16.4*u):Math.max(Math.min(w*.021,12.5),22*u);
  const btnH=Math.max(44,(tall?49:65)*u);
  return {w,h,skyH,tall,u,fieldX,fieldW,fieldH,feet,axis,scale,dw,cx,top,title,sub,actions,
    headerH,headerY,side,headline,blurb,btnH};
}
function createScene(makeCanvas){
 const fields=[false,true].map(n=>{
   const c=makeCanvas(1600,900);drawMeadow(c.getContext('2d'),n);return c;
 });
 let player=null,prev='';
 const ornament=(c,x,y,scale,paint)=>{
   c.save();c.translate(Math.floor(x),Math.floor(y));c.scale(scale,scale);paint();c.restore();
 };
 function sparks(c,clock,dark){
   // Rising portal motes stay behind the figure, clear of the open chest.
   for(let i=0;i<31;i++){
     const t=(i*.618034+clock/(2800+(i%7)*360))%1;
     const x=i%4===1?242+((i*281)%86):437+(i*79)%105;
     const y=i%4===1?167-150*t:481-t*460;
     const dx=x+Math.sin(i+clock/710)*9;
     const k=1.35+i%3*.65;
     c.globalAlpha=Math.sin(t*Math.PI)*(.73+.21*dark);
     if(dark>.01)pixelsGlow(c,dx,y,7*k,'211,98,255',dark*.52);
     c.fillStyle=['#8b40d1','#fda1ff','#bc50f2','#bc59ed'][i%4];
     c.fillRect(dx-k,y-k,k*2,k*2);
     if(i%3===0){
       c.fillRect(dx-.48*k,y-2.35*k,.96*k,k*4.7);
       c.fillRect(dx-2.35*k,y-.48*k,4.7*k,.96*k);
       c.fillStyle='#fff9ff';c.fillRect(dx-.5*k,y-.5*k,k,k);
     }
   }
   c.globalAlpha=1;
 }
 function express(c,P,dark){
   if(P.query>.001){
     c.globalAlpha=P.query;
     ornament(c,511,69+11*(1-P.query),4.55*(.82+.18*P.query),()=>{
       c.rotate(.14);
       const q=['0111110','1111111','1100011','0000011','0001110','0011100','0011000','0000000','0011000','0011000'];
       for(let k=0;k<2;k++)q.forEach((row,j)=>[...row].forEach((s,i)=>{
         if(s==='1'){
           c.fillStyle=k?(j<4?'#fff7ff':'#eedcff'):(dark?'#8d38c6':'#56267c');
           if(!k)c.fillRect(i-1,j-1,3,3.5);else c.fillRect(i-.03,j-.03,1.06,1.06);
         }
       }));
     });
     c.globalAlpha=1;
   }
   if(P.shakeLine>.001){
     c.globalAlpha=P.shakeLine*.95;
     ornament(c,89-9*P.shakeLine,251-22*P.shake,1,()=>{
       c.fillStyle=dark?'#faf4ff':'#614b78';
       for(let j=0;j<2;j++)for(let i=0;i<5;i++){
         c.fillRect(j*10-19+(i-2)**2*1.4,5*i+5*j,4.3,5.15);
       }
     });
     c.globalAlpha=1;
   }
 }
 function draw(canvas,L,P,phase,clock){
   const c=canvas.getContext('2d',{alpha:false});
   const {w,h,skyH,tall,fieldX,fieldW,fieldH,feet,axis,scale,dw,cx,top}=L;
   const dpr=canvas.width/w;
   c.save();c.scale(dpr,canvas.height/h);
   const orbit=paintSky(c,w,skyH,phase,clock,tall,L.copy);
   const dark=skyRamp(.38,.72,phase),amber=duskAmount(phase);
   c.imageSmoothingEnabled=false;
   for(let i=0;i<2;i++){
     if((i===0&&dark===1)||(i===1&&dark===0))continue;
     c.globalAlpha=i?dark:1;
     c.drawImage(fields[i],fieldX,h-fieldH,fieldW,fieldH);
   }
   c.globalAlpha=1;
   if(amber>.01){
     duskOverlay(c, [h-fieldH*.4,h], [
       [0,'#f7975700'],[.45,'#f2924675'],[1,'#9a523355'],
     ], [w,h*.51,h*.49], amber);
   }
   c.save();c.translate(fieldX,h-fieldH);c.scale(fieldW/1600,fieldH/900);
   // Map the sky into the cropped meadow before clipping to its narrow inlet.
   const fieldU = u => (u*w-fieldX)/fieldW;
   paintReflection(c,{sunX:fieldU(orbit.sunX),moonX:fieldU(orbit.moonX)},phase,clock,[1178,664,204,28]);
   c.restore();
   drawDigits(c,cx-dw/2,top,dw,dark>.55);
   c.save();c.translate(axis-406*scale,feet-515*scale);c.scale(scale,scale);
   function shadow(x,y,a,b,opacity){
     c.save();c.translate(x,y);c.scale(a,b);
     const g=c.createRadialGradient(0,0,0,0,0,1);
     g.addColorStop(0,'rgba(13,25,36,'+opacity+')');
     g.addColorStop(.72,'rgba(13,25,36,'+opacity*.5+')');
     g.addColorStop(1,'rgba(13,25,36,0)');
     c.fillStyle=g;c.fillRect(-1,-1,2,2);c.restore();
   }
   shadow(374,515,148,27,.36);shadow(392,512,31,9,.50);shadow(421,517,30,10,.49);
   sparks(c,clock,dark);
   const rw=Math.max(390,Math.min(1410,Math.round(scale*dpr*1.42*20)*30));
   if(!player||player.width!==rw){player=makeCanvas(rw,rw*14/15);prev=''}
   const signature=[...Object.values(P),dark,amber].map(x=>Math.round(x*1000)).join('.');
   if(signature!==prev){
      drawSeeker(player,{...P,night:dark,amber:amber*.5});prev=signature;
   }
   c.imageSmoothingEnabled=true;c.imageSmoothingQuality='high';c.drawImage(player,0,0,600,560);
   express(c,P,dark);
   c.restore();c.restore();
 }
 return draw;
}

export { createScene, layout };
