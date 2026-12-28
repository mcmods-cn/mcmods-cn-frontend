const drawSeeker=(()=>{
  'use strict';
  const D=Math.PI/180, ca=Math.cos(8*D),sa=Math.sin(8*D);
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
    coal:'16141b 211e25 1b1920 100f14 19161e 100e15 24202a 16141b 131218',
    black:'131218 1b1920 100e13 0b0a10 1b1921 121117 151317 0e0c11',
    frame:'2f1b18 281a1a 31201a 352419 241718 271811',
    plate:'5a371a 66401c 573018 603614 59391a',
    plank:'cc7828 d6862c dc882e e19436 d58229 c97a2a cd7921 cb7826 c36f24 e79837',
    goldwood:'e79b39 f1aa46 f6b54a f4ae40 eba143 f5ad4a f8bc50',
    edge:'71401e 753f1a 8a5018 814e1b 7a3e13',
    bronze:'985421 af631d a65b1b b56820 b97327',
    iron:'9c9aa4 b8bcc6 abb3be d6d9d6 ccd1d7 bdc1c9',
    rivet:'ffe39b ffc662 ffd47a f1b04c',
    silver:'e6f1f7 f5fcff dae4f1 f6fbff',
    hinge:'4a4552 3c3437 544955 574f57 4d4950',
    inner:'351e19 42211a 432218 4d2b1b 56331b 462319',
    cavity:'180e11 1f1017 211218 1b1118 231417',
    glow:'3a2b49 443355 42304f 382a4a'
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
    const cell=(mat==='coal'||mat==='black')?14:7;
    let nx=Math.max(1,Math.round(w/cell)),ny=Math.max(1,Math.round(h/cell));
    const key=mat+' '+seed+' '+nx+' '+ny+' '+face;
    if(cache.has(key))return cache.get(key);
    const buf=new Uint32Array(nx*ny);
    for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
      const n=hash(i,j,seed+face*103);
      const a=pal[mat];
      const wood=mat==='plank'||mat==='inner'||mat==='goldwood';
      const axis=face===4||face===5;
      const streak=hash(Math.floor(i/(axis?2:4)),j,seed+face*103);
      buf[j*nx+i]=a[(wood&&n%4!==0?streak:n)%a.length];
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
  let S,W,H,rgba,depth,baseY,nightLight,amberLight=0;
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
    for(let y=off;y<H-off;y++)for(let i=y*W+off,end=y*W+(W-off);i<end;i++){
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



  // The lid, both handles and the inner walls are in chest-local space.
  // There is no item geometry, falling sprite or particle emitter in the cavity.
  function emptyChest(B,open){
    const cube=(x,y,z,w,h,d,material,n=0,lit=1)=>box(B,x,y,z,w,h,d,material,98+n,null,lit);
    // Hollow bottom and four structural sides.
    cube(0,-33,0,132,10,96,'frame');
    cube(0,-27,0,117,4,81,'cavity',8);
    cube(0,-38,0,119,1.6,83,'bronze',20);
    for(let sign of [-1,1]){
      cube(0,3,sign*43.5,132,72,9,'frame',sign);
      cube(sign*61.5,3,0,9,72,81,'frame',sign+5);
      cube(0,5,sign*39,116,57,2,'inner',6+sign,.68);
      cube(sign*57,5,0,2,57,77,'inner',9+sign,.66);
      cube(0,36.4,sign*43,122,5.5,7.5,'bronze',32);
      cube(sign*61,36.4,0,7.5,5.5,84,'bronze',34);
      // Shallow wooden inlays, broad dark rails and a narrow sunlit lip.
      for(let k=0;k<3;k++){
        const y=-20+k*20;
        cube(0,y,sign*48.15,119,19.5,2.1,'plank',k+16+sign*14,1.07);
        cube(sign*66.2,y,0,2.3,19.5,82,'plank',k+26+sign*8,1.06);
        cube(0,y+8.1,sign*49.5,118,2.5,1.1,'goldwood',k+4);
        cube(sign*67.4,y+8.1,0,1.1,2.5,81,'goldwood',k+8);
        cube(0,y-9,sign*49.5,118,2,1,'bronze',k+10);
        cube(sign*67.5,y-9,0,1,2,81,'bronze',k+10);
      }
      cube(0,32,sign*48.4,128,4.6,3,'plate',3);
      cube(sign*66.5,32,0,3,4.6,94,'plate',4);
      cube(0,37.6,sign*46.5,131,4.2,6,'goldwood',5);
      cube(sign*64.5,37.6,0,6,4.2,94,'goldwood',7);
      for(let i of [-1,1]){
        cube(sign*62.5,0,i*45,8,77,8,'frame',17+i);
        for(const h of [-26,25]){
          cube(sign*54,h,i*50.1,4.6,4.6,2,'rivet');
          cube(sign*68.3,h,i*35,2,4,4,'rivet',2);
        }
      }
      cube(sign*44,39.5,49,16,10,8,'hinge',12);
      cube(sign*44,40,53.4,9,7,2,'iron',20);
    }
    // Half clasp on the front of the box. Local -Z points out on the pour.
    cube(0,24,-50.5,18,24,5,'frame',10);
    cube(0,24,-54,12,19,4,'iron',11);
    cube(0,23,-57,6,6,3,'hinge',12);
    const L=joint(B,0,40,48,0,open);
    const lid=(x,y,z,w,h,d,material,n=0,lit=1)=>box(L,x,y,z,w,h,d,material,n+270,null,lit);
    lid(0,13,-48,134,26,98,'frame',1);
    lid(0,26.25,-48,121,2,85,'goldwood',2);
    lid(0,-.6,-48,117,2,79,'plate',3);
    lid(0,-2,-48,108,1.4,70,'inner',4);
    for(let i=0;i<4;i++){
      lid(0,27.4,-80+i*21,118,1.5,18.1,'plank',8+i,1.14);
      lid(0,-3,-75+i*18,104,1,16,'bronze',18+i,.65);
    }
    for(const side of [-1,1]){
      lid(side*67.4,13,-48,2.3,14,86,'goldwood',34+side);
      lid(0,13,-48+side*49.3,121,14,2.5,'goldwood',38+side);
      lid(0,19,-48+side*50.4,117,3,1.4,'rivet',50);
      lid(side*58,-2,-48,5,3,83,'bronze',26);
      lid(0,-2,-48+41*side,119,3,4.4,'bronze',27);
    }
    lid(0,4,-99,21,29,7,'frame',10);
    lid(0,4,-103,15,25,5,'iron',11);
    lid(-4,4,-106,5,22,2,'silver',15);
    lid(0,-3,-106,5,8,1,'hinge',12);
  }
  function seeker(p){
    baseY=515;
    const Y=p.yaw,breath=p.breath;
    const origin=joint(I,406,0,0);
    const feet=joint(origin,0,0,0,-45);
    const swivel=joint(origin,0,0,0,0,0,p.lean*.46);
    const pelvis=pt(swivel,0,218,0);
    const trunk=joint(I,...pelvis,0,0,p.lean);
    const body=joint(trunk,0,-218+breath*1.9,0,Y);
    // Reuse the MCMods enderman's 218-unit legs, 93 × 133 torso and 122-unit head.
    for(const sign of [-1,1]){
      const end=pt(feet,sign*30,0,-sign*9),top=pt(body,sign*27,220,0);
      const low=add(end,[0,6,0]),leg=unit(sub(top,low));
      const legX=unit(cross(leg,feet[3])),legZ=cross(legX,leg);
      box([mul(add(low,top),.5),legX,leg,legZ],0,0,0,20,Math.hypot(...sub(top,low))+2,21,'black',4+sign);
      box(feet,sign*30,4,-sign*9,20.7,8,21.8,'black',81+sign);
    }
    box(body,0,273,0,93,133,51,'coal',5);
    box(body,0,335,0,42,31,39,'black',6);
    const headAnchor=pt(body,0,339,0);
    const neck=joint(I,...headAnchor,p.look,p.pitch,p.roll);
    const head=joint(neck,0,59,0);
    const eyes=faceMap('black',1,p,p.blink);
    box(head,0,0,0,122,122,122,'black',32,eyes);
    const target=pt(body,p.reachX,p.height,p.reach);
    const B=joint(I,...target,p.bearing,p.tilt,p.bank);
    // A two-bone solve pins the palms to the side panels through the full flip.
    // The preferred bend is downwards, a little out from its side of the chest.
    for(const s of [-1,1]){
      const a=pt(body,s*56,328,0),b=pt(B,s*74,1,3);
      const d=sub(b,a),length=Math.hypot(...d),v=unit(d);
      let pole=dir(body,s*.28,-1,.04);
      pole=unit(sub(pole,mul(v,pole[0]*v[0]+pole[1]*v[1]+pole[2]*v[2])));
      const upper=120,lower=117;
      const along=Math.min(length,(upper*upper-lower*lower+length*length)/(2*length));
      const e=add(add(a,mul(v,along)),mul(pole,Math.sqrt(Math.max(0,upper*upper-along*along))));
      beam(I,a,e,22,23,'coal',20+s);
      beam(I,e,b,23,24,'black',26+s);
      box(B,s*73,1,3,24,26,29,'coal',45+s);
    }
    emptyChest(B,p.open);
  }


  // Buffers are reused. The original character rig is drawn over transparency.
  const pool=new WeakMap();
  function render(canvas,opts={}){
    const pose=Object.assign({gx:0,gy:0,lean:0,privacy:0,blink:0,breath:0,time:0},opts);
    nightLight=pose.night||0;W=canvas.width;H=canvas.height;S=W/600;
    const ctx=canvas.getContext('2d');
    let mem=pool.get(canvas);
    if(!mem||W!==mem.w||H!==mem.h){
      mem={w:W,h:H,image:ctx.createImageData(W,H),z:new Float32Array(W*H)};
      pool.set(canvas,mem);
    }
    depth=mem.z;depth.fill(-1e6);
    rgba=new Uint32Array(mem.image.data.buffer);rgba.fill(0);
    seeker(pose);
    finish();ctx.putImageData(mem.image,0,0);
  }
  return render;
})();
export { drawSeeker };
