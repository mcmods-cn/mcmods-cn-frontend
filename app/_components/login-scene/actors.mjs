import { chatAct } from './conversation.mjs';
const drawActors=(()=>{
  'use strict';
  const D=Math.PI/180, ca=Math.cos(11*D),sa=Math.sin(11*D);
  const mix=(a,b,t)=>a+(b-a)*t, sat=x=>Math.max(0,Math.min(1,x));
  const smooth=x=>(x=sat(x),x*x*(3-2*x));
  const add=(p,q)=>[p[0]+q[0],p[1]+q[1],p[2]+q[2]];
  const sub=(p,q)=>[p[0]-q[0],p[1]-q[1],p[2]-q[2]];
  const mul=(p,x)=>[p[0]*x,p[1]*x,p[2]*x];
  const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
  const unit=v=>mul(v,1/Math.hypot(...v));
  const I=[[0,0,0],[1,0,0],[0,1,0],[0,0,1]];
  function dir(M,x,y,z){
    return add(add(mul(M[1],x),mul(M[2],y)),mul(M[3],z));
  }
  const pt=(m,x,y,z)=>add(m[0],dir(m,x,y,z));
  function joint(m,x,y,z,yaw=0,pitch=0,roll=0){
    const p=pt(m,x,y,z);
    let X=m[1],Y=m[2],Z=m[3];
    function rot(A,B,a){
      const c=Math.cos(a*D),s=Math.sin(a*D);
      return [add(mul(A,c),mul(B,-s)),add(mul(A,s),mul(B,c))];
    }
    if(roll)[X,Y]=rot(X,Y,roll);
    if(yaw)[X,Z]=rot(X,Z,yaw);
    if(pitch)[Z,Y]=rot(Z,Y,pitch);
    return [p,X,Y,Z];
  }
  const pal={
    leather:'94522b a45f34 8e4c29 9f572e 97512b 814628 9b5430 99512a 905033',
    binding:'63331d 5d2d1d 66381f 703c20 6c3b27',
    hideTop:'a76436 aa693c b36c3d 9c592e a56135 9c5933 ac6433',
    stitch:'f0b668 e9a353 f7c47b c88345',
    skull:'e1e1df d7d7d6 e4e3e0 cccccc ebeae6 d9d9d6 e8e8e6 c4c3c5',
    bone:'dddedb d6d5d3 cccbc8 dbdbd9 e3e2df dbd9d6 e9e9e7',
    joint:'b1b1b1 bfbeba c4c3c0 c7c6c4',
    coal:'16141b 211e25 1b1920 100f14 19161e 100e15 24202a 16141b 131218',
    black:'131218 1b1920 100e13 0b0a10 1b1921 121117 151317 0e0c11',
    dirt:'9b6949 845639 8a5c42 71432c ad7855 8f5d43 77503a 986245 b27c56 8c6954 6f5141 a06b48',
    sod:'74b638 81bd42 639c35 8acf41 5e9f30 75b13a 87c345 78b141 90c647',
    skin:'4f882f 4c822b 558e30 5a8e36 609739 4c7c2c 48772c 598f32 578e30 508432',
    green:'3d6b26 487c2b 457329 548735 50802e 457428 578c30',
    shirt:'06b5b5 06b8b9 00b1b4 04c2bf 06bab7 01aeae 04b9b5',
    pants:'4143ad 4445aa 4345ad 4144ac 4547b3 343895 3a3fa4',
    shoe:'514f50 565556 605c59 575556 65615e 524f4f',
    lime:'55aa40 61bd48 459a36 94e573 74d354 257e29 4eb33d 9ada7b 68cd50 247a29 aee49c 48ac36 58c04c 35872f',
    foot:'151e18 152617 09100b 0c1d0c',
    wood:'bc7724 ad631e 975114 a96d24 b27a2b',
    gold:'ebb550 d3973c e8a542 eeb453',
    bark:'352110 351d0c 2a180d 412513',
    cord:'4f402e 65503d 33281e 463626',
    grip:'73431c 7b4716 6b3b17'
  };
  function rgb(hex){
    let n=parseInt(hex,16);return (n>>16)|((n&0xff00))|((n&255)<<16);
  }
  for(const name in pal)pal[name]=pal[name].split(' ').map(rgb);
  const hash=(x,y,s)=>{
    let a=(Math.imul(x+23,374761393)^Math.imul(y+3,668265263)^Math.imul(s,1274126177))|0;
    a=Math.imul(a^(a>>>13),1274126177);
    return (a^(a>>>16))>>>0;
  };
  const cache=new Map();
  function texture(mat,seed,w,h,face){
    const cell=mat==='dirt'||mat==='sod'?7:mat==='lime'?10:(mat==='skull'||mat==='skin'||mat==='black'||mat==='shirt'||mat==='pants')?14:11;
    let nx=Math.max(1,Math.round(w/cell)),ny=Math.max(1,Math.round(h/cell));
    const key=mat+' '+seed+' '+nx+' '+ny+' '+face;
    if(cache.has(key))return cache.get(key);
    const buf=new Uint32Array(nx*ny);
    for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
      const n=hash(i,j,seed+face*103);
      let m=mat;
      if(m==='dirt'&&(face===4||face<4&&j<2+hash(i,113,seed+103*face)%4))m='sod';
      if(m==='skin'&&face===0&&j<2&&hash(i,3,seed)%4!==0)m='green';
      if(m==='shirt'&&j===0&&face===0&&Math.abs(i-(nx-1)*.5)<1.5)m='green';
      if(m==='lime'&&face===5)m='foot';
      const a=pal[m];buf[j*nx+i]=a[n%a.length];
    }
    const t={buf,nx,ny};cache.set(key,t);return t;
  }
  // Eye whites and pupils are drawn in the local UV of the head.
  function faceMap(mat,id,pose,b){
    const nx=128,ny=128,buf=new Uint32Array(16384),t=texture(mat,31+id,120,120,0);
    for(let v=0;v<128;v++)for(let u=0;u<128;u++)buf[v*128+u]=t.buf[Math.floor(v*t.ny/128)*t.nx+Math.floor(u*t.nx/128)];
    function fill(x,y,w,h,c){
      let col=rgb(c),i=Math.max(0,Math.round(x)),e=Math.min(128,Math.round(x+w));
      for(let r=Math.max(0,Math.round(y));r<Math.min(128,Math.round(y+h));r++)buf.fill(col,128*r+i,128*r+e);
    }
    if(id===0){
      fill(48,80,32,16,'a3a19e');fill(24,95,80,16,'39373a');fill(24,95,80,5,'242328');
      fill(12,112,104,3,'cccac6');
    }
    if(id===2){
      fill(48,78,32,15,'385d21');fill(32,93,64,16,'3b6423');fill(48,93,32,14,'31551c');
      fill(48,64,32,15,'5c9131');
    }
    if(id===3){
      fill(48,64,32,16,'0b130c');fill(32,80,64,32,'070e09');
      fill(32,110,16,18,'070e09');fill(80,110,16,18,'070e09');
    }
    const talk=pose.talkOpen||0;
    if(talk>.05){
      if(id===0)fill(34,97,60,13+13*talk,'1d2027');
      if(id===2)fill(40,94,48,8+15*talk,'172e17');
      if(id===3)fill(39,108,50,3+9*talk,'070e09');
    }
    for(let s of [-1,1]){
      const purple=id===1;
      const w=purple?45:32,h=[22,17,21,32][id],x=64+s*(purple?39:32)-w/2,cy=[69,73,65,48][id];
      const ah=h*(1-b);
      if(ah<=4){
        const ink=purple?'bb4eda':id===0?'453e41':'112415';
        fill(x+1,cy-2,w-2,5,ink);
        if(!purple){fill(x+1,cy-5,5,4,ink);fill(x+w-6,cy-5,5,4,ink)}
      }else{
        const y=cy-ah/2;
        fill(x,y-2,w,ah+3,purple?'9827c8':id===0?'79777b':id===2?'2b501c':'265022');
        fill(x,y,w,ah,purple?'e658fa':['666267','','405b2e','2c5532'][id]);
        const pw=purple?15:20,ph=purple?ah*.78:ah*.76;
        const px=x+(w-pw)*(.5+.49*pose.gx),py=y+(ah-ph)*(.5+.49*pose.gy);
        fill(px,py,pw,ph,purple?'fff0ff':'060709');
        if(!purple&&ah>=12)fill(px+2,py+2,4,4,id===0?'aaaaa8':'a9caa1');
        if(purple){fill(x,y+1,w,2,'f88dff');fill(px+2,py,4,ph,'fffaff')}
      }
    }
    return {buf,nx,ny};
  }
  let S,W,H,rgba,depth,baseY,nightLight,oakShade=0,amberLight=0;
  const project=p=>[p[0]*S,(baseY-p[1]*ca+p[2]*sa)*S,p[1]*sa+p[2]*ca];
  const shade=(v,light)=>Math.max(0,Math.min(255,v*light+0.5))|0;
  function quad(center,U,V,normal,w,h,tex,light){
    const [ex,ey,ez]=project(sub(center,add(mul(U,w/2),mul(V,h/2))));
    let ax=U[0]*w*S,ay=(-U[1]*ca+U[2]*sa)*w*S,az=(U[1]*sa+U[2]*ca)*w;
    let bx=V[0]*h*S,by=(-V[1]*ca+V[2]*sa)*h*S,bz=(V[1]*sa+V[2]*ca)*h;
    let det=ax*by-ay*bx;
    if(Math.abs(det)<.01)return;
    const x0=Math.max(0,Math.floor(ex+Math.min(ax,0)+Math.min(bx,0)));
    const x1=Math.min(W,Math.ceil(ex+Math.max(ax,0)+Math.max(bx,0)));
    const y0=Math.max(0,Math.floor(ey+Math.min(ay,0)+Math.min(by,0)));
    const y1=Math.min(H,Math.ceil(ey+Math.max(ay,0)+Math.max(by,0)));
    let {nx,ny,buf}=tex;
    const ux=by/det,vx=-ay/det,uy=-bx/det,vy=ax/det;
    for(let y=y0;y<y1;y++){
      let u=ux*(x0+.5-ex)+uy*(y+.5-ey),v=vx*(x0+.5-ex)+vy*(y+.5-ey),i=y*W+x0;
      for(let x=x0;x<x1;x++,u+=ux,v+=vx,i++){
        if(u<0||v<0||u>=1||v>=1)continue;
        const z=ez+u*az+v*bz;
        if(z<=depth[i])continue;
        const c=buf[(v*ny|0)*nx+(u*nx|0)];
        let l=light*(1.034-.081*v+.028*(u-.5));
        if(u*w<1.25||v*h<1.25)l*=1.095;
        if((1-u)*w<1.25||(1-v)*h<1.25)l*=.81;
        if((c&255)>180&&(c>>>16)>226&&((c>>8)&255)<185)l=Math.max(l,1.05);
        let rr=shade(c&255,l),gg=shade((c>>8)&255,l),bb=shade(c>>>16,l);
        if(oakShade){
          const cool=oakShade*(.93-.10*normal[1]-.075*normal[0]);
          rr=shade(rr,1-.30*cool);gg=shade(gg,1-.215*cool);bb=shade(bb,1-.085*cool);
        }
        if(amberLight>0){
          const rim=amberLight*Math.max(0,normal[1]+Math.abs(normal[0])*.55);
          rr=Math.min(255,shade(rr,1+amberLight*.12)+rim*35)|0;
          gg=Math.min(255,shade(gg,1-amberLight*.085)+rim*18)|0;
          bb=shade(bb,1-amberLight*.18);
        }
        if(nightLight>0){
          const lamp=rr>158&&bb>180&&gg<rr*.80;
          const f=nightLight*(lamp?.06:1),rim=normal[1]>.55?1:.35;
          rr=shade(rr,1-.37*f)+f*7*rim|0;
          gg=shade(gg,1-.255*f)+f*11*rim|0;
          bb=Math.min(255,shade(bb,1-.055*f)+f*(15+rim*14))|0;
        }
        depth[i]=z;rgba[i]=0xff000000|rr|(gg<<8)|(bb<<16);
      }
    }
  }
  function box(M,x,y,z,w,h,d,mat,seed,faceTex=null,lit=1){
    const O=pt(M,x,y,z),X=M[1],Y=M[2],Z=M[3],mX=mul(X,-1),mY=mul(Y,-1),mZ=mul(Z,-1);
    function plane(f,N,U,V,a,b,c){
      if(N[1]*sa+N[2]*ca<=0.00001)return;
      const ftex=f===0&&faceTex?faceTex:texture(mat,seed,a,b,f);
      const brightness=(.794+.174*N[2]+.188*N[0]+.347*N[1])*lit;
      quad(add(O,mul(N,c/2)),U,V,N,a,b,ftex,brightness);
    }
    plane(0,Z,X,mY,w,h,d);plane(1,mX,Z,mY,d,h,w);
    plane(2,mZ,mX,mY,w,h,d);plane(3,X,mZ,mY,d,h,w);
    plane(4,Y,X,Z,w,d,h);plane(5,mY,X,mZ,w,d,h);
  }
  function beam(m,a,b,w,d,mat,seed,lit=1){
    const u=pt(m,...a),v=pt(m,...b),Y=unit(sub(v,u));
    let X=cross(Y,m[3]);
    if(Math.hypot(...X)<.4)X=cross(Y,m[2]);
    X=unit(X);const Z=cross(X,Y);
    box([mul(add(u,v),.5),X,Y,Z],0,0,0,w,Math.hypot(...sub(v,u))+1.3,d,mat,seed,null,lit);
  }
  // Visual outlines and depth-dependent contact shading, independent of UVs.
  function finish(){
    const off=Math.max(1,Math.round(1.65*S)),up=off*W;
    for(let y=Math.floor(78*S);y<Math.floor(704*S);y++)for(let i=y*W+Math.floor(107*S),end=y*W+Math.floor(1300*S);i<end;i++){
      const z=depth[i];if(z<-1e5)continue;
      const a=depth[i-off],b=depth[i+off],c=depth[i-up],d=depth[i+up];
      let k=1;
      if(a<-1e5||b<-1e5||c<-1e5||d<-1e5)k=.68;
      else if(a-z>18||b-z>18||c-z>18||d-z>18)k=.73;
      else if(z-a>24||z-b>24||z-d>24)k=.86;
      if(k<1){
        const t=rgba[i];
        rgba[i]=0xff000000|(((t&255)*k)|0)|((((t>>8)&255)*k|0)<<8)|((((t>>16)&255)*k|0)<<16);
      }
    }
  }


  function bow(m){
    // Pixel-built arc and string. Its pivot is the skeleton's left grip in view.
    const B=joint(m,-75,144,72,-8,-2,-3);
    const arc=[[-8,-4],[-7,-4],[-6,-4],[-5,-3],[-4,-3],[-3,-2],[-2,-2],[-1,-1],[0,0],[1,1],[2,2],[2,3],[3,4],[3,5],[3,6],[3,7],[3,8]];
    const u=10.5;
    for(let [x,y] of arc)box(B,x*u,y*u,0,u*2.45,u*2.45,12,'bark',51+y);
    for(let [x,y] of arc)box(B,x*u,y*u,0,u*1.47,u*1.47,16,(y>=-1&&y<=1)?'grip':(y%3===0?'gold':'wood'),71+y);
    for(let i=1;i<19;i++)box(B,-8*u+11*u*i/19,-4*u+12*u*i/19,0,7.1,7.8,6.5,'cord',88+i);
  }
  const marks=[[293,638],[563,621],[832,633],[1114,654]];
  const sizes=[116,122,122,118];
  function leatherHelm(m){
    // All pieces use the head basis, including the seam and ear guards.
    box(m,0,48,0,138,43,138,'leather',741);
    box(m,0,69.6,0,132,4,132,'hideTop',734);
    box(m,0,30,0,139,6,139,'binding',735);
    box(m,0,60,0,139,6,139,'binding',736);
    box(m,0,54,0,139,4,139,'hideTop',737);
    box(m,0,4,-65,136,56,10,'binding',739);
    for(const side of [-1,1]){
      box(m,side*65,0,-7,11,63,123,'leather',753+side);
      box(m,side*65,-30,-6,12,6,124,'binding',755+side);
      box(m,side*65,-1,56,13,66,24,'binding',757+side);
      box(m,side*64,1,61,12,62,15,'leather',759+side);
      for(let i=-3;i<=3;i++){
        box(m,i*17,72,side*57,10,1.7,4,'stitch',775+i);
        box(m,side*57,72,i*17,4,1.7,10,'stitch',785+i);
        box(m,i*17,62,side*69.6,5,9,1.6,'stitch',794+i);
      }
      box(m,side*63,-20,69,6,6,2.6,'stitch',821+side);
    }
  }
  function figure(id,pose){
    const [X,Y]=marks[id];baseY=Y;
    const p=pose.privacy,l=pose.lean,breath=pose.breath;
    const chat=p<.001&&l<.06?chatAct(pose.chat,id):null;
    const weight=chat?.amount||0;
    oakShade=id===0?1-nightLight*.53:0;
    amberLight=(pose.amber||0)*(id===0?.3:1);
    const al=sat((p-[.02,.065,0,0][id])/[.96,.935,1,.91][id]);
    const turn=al, lean=l*(1-smooth(p*1.55));
    const yaw=mix(mix([14,13,16,19][id]+lean*[5,6,5,7][id],id===2?2:183,turn),chat?chat.side*[21,13,16,24][id]:0,weight);
    const awake=1-smooth(1.2*p);
    const sway=pose.down?0:(1-lean)*awake*breath*[1.15,.65,-1,1][id];
    const angle=[7,9.5,10,14][id]*lean+sway+(chat?weight*chat.side*(1.7+chat.nod*1.4):0);
    const center=joint(I,X,0,0);
    const feet=joint(center,0,0,0,yaw);
    const tilted=joint(center,0,0,0,0,0,angle);
    const hip=[142,218,150,60][id],pivot=pt(tilted,0,hip,0);
    const upper=joint(I,...pivot,0,0,angle+lean*[3.5,4,5,4][id]);
    const bob=breath*[2.2,2.5,2.4,1.8][id];
    const body=joint(upper,0,-hip+bob,0,yaw);
    if(id!==3){
      for(const sign of [-1,1]){
        const half=[27,27,27][id]*sign;
        const w=[24,20,51][id],d=[25,21,52][id],sock=[10,8,27][id];
        const bottoms=pt(feet,half,0,0),top=pt(body,half,hip+2,0);
        const leg=unit(sub(top,add(bottoms,[0,sock-2,0])));
        const legX=unit(cross(leg,feet[3])),legZ=cross(legX,leg);
        const lower=add(bottoms,[0,sock-4,0]);
        box([mul(add(lower,top),.5),legX,leg,legZ],0,0,0,w,Math.hypot(...sub(top,lower))+2,d,['bone','black','pants'][id],4+sign);
        box(feet,half,sock/2,0,w+.7,sock,d+.8,['bone','black','shoe'][id],81+sign);
      }
    }else{
      for(const sign of [-1,1])for(const side of [-1,1]){
        const x=sign*36,z=side*32;
        box(feet,x,35,z,53,52,54,'lime',31+sign*10+side);
        box(feet,x,6,z,53,12,54,'foot',61+sign*10+side);
      }
    }
    const headBase=[279,339,292,214][id],size=sizes[id];
    const headP=pt(body,0,headBase,0);
    const hg=awake*pose.gx,vg=awake*pose.gy;
    let bearing=yaw+hg*16+Math.min(0,hg)*21+(1-p)*(lean*5-2);
    let pitch=vg*14+lean*1.2+breath*.85+p*(id===2?6:0);
    let roll=angle*.48-lean*[11,12,10,13][id]+hg*1.5+[-1,0,-3,1][id]*(1-p);
    if(pose.down){
      // Pitch at the neck, keeping the feet, hips and shoulders upright.
      // Fade the curious look out as the privacy pose takes over.
      const down=awake*sat(pose.gy);
      bearing=mix(bearing,0,down);
      pitch+=down*14;
      roll*=1-down;
    }
    if(chat){
      bearing=mix(bearing,chat.yaw,weight);pitch=mix(pitch,chat.pitch,weight);roll=mix(roll,chat.roll,weight);
    }
    const H=joint(I,...headP,bearing,pitch,roll);
    const head=joint(H,0,size/2-2,0);
    // Only two enderman upper arms and two linked forearms. The single grass
    // block is a child of the same local transform as both palms.
    if(id===0){
      box(body,0,150,0,91,33,45,'bone',6);
      box(body,0,218,0,24,132,23,'joint',7);
      box(body,0,264,0,100,24,44,'bone',8);
      for(let i=0;i<3;i++){
        let y=249-i*23;
        for(let z of [-1,1])box(body,0,y,19*z,87-i*5,14,13,'bone',9+i+z*11);
        for(let s of [-1,1])box(body,s*(39-i*2.5),y,0,10,14,40,'bone',12+i+s);
      }
      box(body,0,235,24,17,72,10,'bone',23);
      box(body,0,235,-24,18,82,10,'bone',24);
      beam(body,[-59,274,0],[-72,190,20],23,24,'bone',25);
      beam(body,[-72,192,20],[-75,144,55],24,24,'bone',28);
      const gesture=chat?chat.speaking*(.87+.11*chat.open):0;
      const elbow=[66+gesture*12,204+gesture*12,5+lean*12+gesture*30];
      beam(body,[56,273,0],elbow,24,23,'bone',26);
      beam(body,elbow,[76+gesture*26,133+gesture*92,11+lean*25+gesture*80],24,23,'bone',27);
      box(body,-75,144,55,25,25,26,'bone',27);
      bow(body);
    }else if(id===1){
      box(body,0,273,0,93,133,51,'coal',5);
      box(body,0,335,0,42,31,39,'black',6);
      const carry=joint(body,0,270+breath*1.3+(chat?chat.speaking*6:0),80,-3,0,-2*lean);
      box(carry,0,0,0,102,101,102,'dirt',17);
      for(let s of [-1,1]){
        const elbow=[s*63,228,26],palm=pt(carry,s*54,-39,43);
        beam(body,[s*56,329,0],elbow,22,23,'coal',20+s);
        const e=pt(body,...elbow);
        beam(I,e,palm,23,24,'black',26+s);
        box(carry,s*54,-39,43,24,24,26,'coal',45+s);
      }
    }else if(id===2){
      box(body,0,218,0,107,145,55,'shirt',21);
      box(body,0,289,0,53,30,42,'green',45);
      for(let s of [-1,1]){
        // The cover motion folds at the elbow and swings in towards the nose.
        const cover=smooth((p-.05)/.77);
        const origin=[s*74,267,0];
        let elbow=[s*mix(78,83,cover),mix(253,272,cover),mix(64,71,cover)];
        const wave=chat&&chat.side===s?chat.speaking*(.87+.1*chat.open):0;
        let hand=[s*mix(75,26,cover),mix(227+lean*14+wave*59,352,cover),mix(150-wave*13,86,cover)];
        const cuff=origin.map((n,i)=>mix(n,elbow[i],.76));
        beam(body,origin,cuff,51,50,'shirt',14+s);
        beam(body,cuff,elbow,49,49,'green',40+s);
        let ext=add(hand,mul(unit(sub(hand,elbow)),12));
        beam(body,elbow,ext,47,49,'skin',47+s);
      }
    }else{
      box(body,0,130,0,87,174,59,'lime',88);
    }
    const mat=['skull','black','skin','lime'][id];
    const look=chat?{...pose,gx:mix(pose.gx,chat.side*.92,weight),gy:mix(pose.gy,chat.pitch/20,weight),talkOpen:chat.open}:pose;
    const eyes=faceMap(mat,id,look,pose.blink);
    box(head,0,0,0,size,size,size,mat,31+id,eyes);
    if(id===2)leatherHelm(head);
  }
  // Buffers are reused. The original character rig is drawn over transparency.
  const pool=new WeakMap();
  function render(canvas,opts={}){
    const pose=Object.assign({gx:0,gy:0,lean:0,privacy:0,blink:0,breath:0,time:0},opts);
    nightLight=pose.night||0;W=canvas.width;H=canvas.height;S=W/1440;
    const ctx=canvas.getContext('2d');
    let mem=pool.get(canvas);
    if(!mem||W!==mem.w||H!==mem.h){
      mem={w:W,h:H,image:ctx.createImageData(W,H),z:new Float32Array(W*H)};
      pool.set(canvas,mem);
    }
    depth=mem.z;depth.fill(-1e6);
    rgba=new Uint32Array(mem.image.data.buffer);rgba.fill(0);
    for(let i=0;i<4;i++)figure(i,pose);
    finish();ctx.putImageData(mem.image,0,0);
  }
  return render;
})();


export { drawActors };
