import { drawActors } from './actors.mjs';
import { drawTerrain } from './terrain.mjs';
import { drawOak } from './oak.mjs';
import { paintSky, paintReflection, nightLights, pixelsGlow, skyRamp, duskAmount } from './sky.mjs';
import { speech } from './conversation.mjs';
// Visible layout units are CSS pixels, independent of render resolution.
function sceneLayout(w,h){
  const small=w<1024||h>1.18*w;
  const u=small?Math.min(1,Math.max(.73,w/516)):Math.min(1.25,Math.max(.74,Math.min(w/1600,h/900)));
  const cardW=small?Math.min(w-30,475):Math.max(376,468*u);
  const cardX=small?(w-cardW)/2:Math.min(.7775*w-cardW/2,w-cardW-.044*w);
  const landscape=small && w>h*1.5 && h<470;
  const height=small?Math.max(310,Math.min(w*.79+18,landscape?h:Math.max(550,h*.65))):h;
  const center=small?w*.5:Math.min(cardX*.522,h*.635);
  const s=small?Math.min(w*.000736,(height-181)/512,height*.00087):Math.min(cardX*.000773,h*.000958);
  const x=center-715*s,y=height*.857-638*s;
  const oakEnd=x+432*s;
  // Centre both lines above the four actors. Reserve the highest speech bubble
  // even when the window is too short for the preferred vertical position.
  const subSize=Math.min(18,Math.max(12,w*.032));
  const copyH=small?Math.min(40,Math.max(27,w*.06))*1.18+4+subSize*1.45:101*u;
  const pixel=Math.max(small?2:2.5,4.9*s);
  const bh=Math.round(Math.max(small?13:14,24*s)*1.98/pixel)*pixel;
  const chatTop=y+113*s-3*pixel-bh;
  const copyY=Math.max(18,Math.min(chatTop-copyH-17,height*(small?.078:.115)));
  const copyX=center;
  // A short three-block crown leaves the sky open between the tree and header.
  // Its right edge and the shadow stay attached to the skeleton's position.
  const crownBase=Math.min(height*.514,y+174*s);
  const leafScale=Math.min(oakEnd/330,(crownBase-height*(landscape?.22:small?.295:.15))/320);
  return {w,h,height,small,landscape,u,cardW,cardX,center,s,x,y,oakEnd,copyY,copyX,crownBase,leafScale,
    cardY:small?height*.95:Math.max(24, .5*h-Math.max(275,315*u))};
}
function createWorld(makeCanvas){
  const lands=[false,true].map(n=>{
    const a=makeCanvas(1600,900);drawTerrain(a.getContext('2d'),n);return a;
  });
  const oaks=[false,true].map(n=>{
    const a=makeCanvas(330,900);drawOak(a.getContext('2d'),n);return a;
  });
  // A third terrain palette for the last rays of light, including the oak.
  const sunset=[];
  for(const layer of [lands,oaks]){
    const pic=makeCanvas(layer[0].width,900),p=pic.getContext('2d');
    p.drawImage(layer[0],0,0);p.globalAlpha=.38;p.drawImage(layer[1],0,0);p.globalAlpha=1;
    p.globalCompositeOperation='source-atop';
    const warm=p.createLinearGradient(0,250,0,900);
    warm.addColorStop(0,'#f5883820');warm.addColorStop(.38,'#aa4b494a');warm.addColorStop(.62,'#a4483c39');
    warm.addColorStop(.79,'#f9a1383b');warm.addColorStop(1,'#6b2e2533');
    p.fillStyle=warm;p.fillRect(0,0,pic.width,900);sunset.push(pic);
  }
  let cast,cache='';
  function draw(canvas,L,pose,night,ms,quality=1){
    const {w,h,height,small,x,y,s}=L;
    const c=canvas.getContext('2d',{alpha:false});
    c.save();c.scale(canvas.width/w,canvas.height/h);
    paintSky(c,w,height,night,ms,small,L.copy);
    c.imageSmoothingEnabled=false;
    function fillWorld(pic){
      c.drawImage(pic,0,0,1600,900,0,0,w,height);
      // Phone layout continues the cutaway earth underneath the form.
      if(h>height){
        const tile=Math.max(14,Math.ceil(50*height/900));
        for(let row=Math.floor(height);row<h;row+=tile)c.drawImage(pic,0,858,1600,42,0,row,w,tile);
      }
    }
    const glow=duskAmount(night),blue=skyRamp(.35,.79,night);
    const layer=(items,mid,paint)=>{
      if(blue<1)paint(items[0]);
      if(blue>0){c.globalAlpha=blue;paint(items[1]);c.globalAlpha=1}
      if(glow>0){c.globalAlpha=glow;paint(mid);c.globalAlpha=1}
    };
    layer(lands,sunset[0],fillWorld);
    paintReflection(c,w,height,night,ms,small);
    layer(oaks,sunset[1],pic=>{
      const end=L.oakEnd;
      // Keep the square leaf planes together, stretching only the trunk
      // between the leaves and the ground on tall screens.
      const {crownBase,leafScale}=L;
      // On a short landscape phone the centred group leaves extra space
      // on the left. Extend the cropped oak with its other half.
      const span=L.landscape?Math.min(end,365*s):end;
      const slice=(a,b,lo,hi)=>{
        if(span===end) {
          c.drawImage(pic,0,a,330,b-a,0,lo,end,hi-lo+.6);
          return;
        }
        // Reflect only the right half around the centre of the oak log.
        const mid=59,half=span*(330-mid)/330;
        c.save();c.translate(end-half,lo);
        for(const side of [1,-1]){
          c.save();c.scale(side,1);
          c.drawImage(pic,mid,a,330-mid,b-a,-.5,0,half+.5,hi-lo+.6);
          c.restore();
        }
        c.restore();
      };
      slice(0,456,crownBase-456*leafScale,crownBase);
      slice(456,695,crownBase,height*695/900);
      slice(695,900,height*695/900,height);
    });
    nightLights(c,w,height,blue,ms);
    c.save();c.translate(x,y);c.scale(s,s);
    const marks=[[293,638,93],[563,621,89],[832,633,104],[1114,654,99]];
    for(const [cx,cy,r] of marks){
      c.save();c.translate(cx-6,cy+1);c.scale(r,23);
      const pen=c.createRadialGradient(0,0,0,0,0,1);
      pen.addColorStop(0,'#0a1e04a0');pen.addColorStop(.75,'#0c180950');pen.addColorStop(1,'#11140300');
      c.fillStyle=pen;c.fillRect(-1,-1,2,2);c.restore();
    }
    const cx=563+56*pose.lean*(1-pose.privacy);
    for(let i=0;i<23;i++){
      const unit=(i*.618+ms/4600)%1;
      const X=cx+(i%2?1:-1)*(79+(i*29)%47)+Math.cos(i*2+.0019*ms)*10;
      const Y=491-402*unit+Math.sin(i*5+ms*.002)*4;
      const r=2+i%5,alpha=Math.sin(unit*Math.PI)*.84;
      if(night>.01)pixelsGlow(c,X,Y,13,'189,65,255',night*alpha*.6);
      c.globalAlpha=alpha*.28;c.fillStyle='#d955ff';c.fillRect(X-r,Y-r,2*r,2*r);
      c.globalAlpha=alpha;c.fillStyle=night>.5?'#f89bff':'#ca42f7';c.fillRect(X-r/2,Y-r/2,r,r);
      if(i%4===1){c.fillRect(X-r,Y-1,2*r,2);c.fillRect(X-1,Y-r,2,2*r)}
      c.globalAlpha=1;
    }
    const renderW=20*Math.max(28,Math.min(144,Math.round(72*quality)));
    if(!cast||cast.width!==renderW){cast=makeCanvas(renderW,renderW*11/20);cache=''}
    const signature=[pose.gx,pose.gy,pose.blink,pose.breath,pose.lean,pose.privacy,night,pose.chat?.pair??-1,pose.chat?.elapsed||0,pose.chat?.strength??1].map(v=>Math.round(v*1200)).join(',');
    if(signature!==cache){
      drawActors(cast,{...pose,night:blue,amber:glow});cache=signature;
    }
    c.imageSmoothingEnabled=true;c.imageSmoothingQuality='high';c.drawImage(cast,0,0,1440,792);c.restore();
    speech(c,L,pose,night);
    c.restore();
  }
  return draw;
}

export { sceneLayout, createWorld };
