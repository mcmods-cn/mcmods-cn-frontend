const duration=7200;
const sat=n=>Math.min(1,Math.max(0,n));
const curve=n=>(n=sat(n),n*n*(3-2*n));
function plan(ms,pointer={x:0,y:0}){
  const t=((ms%duration)+duration)%duration;
  function key(...frames){
    for(let i=2;i<frames.length;i+=2)if(t<=frames[i]){
      const u=curve((t-frames[i-2])/(frames[i]-frames[i-2]));
      return frames[i+1]*u+frames[i-1]*(1-u);
    }
    return frames[frames.length-1];
  }
  const breath=Math.sin(2*Math.PI*t/3600);
  // Each downbeat travels quicker than the recovery, with a slight recoil at the wrist.
  const shake=key(0,0,260,0,500,1,630,-.82,770,.22,880,.02,1090,1,1220,-1,1390,.28,1580,0);
  const flip=key(0,1,2110,1,2470,.82,3130,0,3380,.033,3660,0,5370,0,5670,.04,6220,.56,6710,1,6960,1);
  const check=key(0,0,2590,0,3300,1,4080,1,4670,0,7200,0);
  const lookUp=key(0,0,3970,0,4590,1,5150,1,5860,0);
  const shrug=key(0,0,4270,0,4740,1,5080,.87,5470,0);
  const open=key(0,126,340,126,536,111,714,133,884,124,1110,108,1240,101,1380,134,1520,122,2010,124,2790,114,3130,120,3490,112,3820,114,3950,114,4490,0,4600,6,4730,0,5890,0,6120,11,6420,99,6680,136,6920,119,7200,126);
  const blink=Math.max(...[1640,3960,5100,5300,6450].map(k=>sat(1-Math.abs(t-k)/91)));
  const height=key(0,312,2150,312,2470,325,3000,223,3330,218,3860,218,4420,240,5130,240,5600,221,6360,343,6700,307,6980,314,7200,312)+shake*27+shrug*14+breath*2.1;
  const lookFloor=key(0,0,1450,0,1850,1,2530,0);
  const tilt=key(0,139,330,139,520,131,660,166,820,139,1080,130,1230,174,1460,137,1800,142,2130,150,2410,143,2780,63,3130,-9,3350,1,3650,-8,4000,-6,4500,1,5180,1,5580,-12,5990,30,6380,108,6650,154,6910,136,7200,139);
  const query=key(0,0,4460,0,4600,1,5300,1,5570,0);
  const shakeLine=key(0,0,520,0,605,1,830,0,1110,0,1210,1,1510,0);
  return {
    breath,blink,tilt,open,query,shakeLine,shake,lookUp,
    yaw:-51-6*flip+10*lookUp,
    reachX:-6-6*flip,reach:153+34*flip+13*check+shake*6,
    height,lean:-4-3*flip-7*check+shrug*5-shake*1.2,
    bearing:-42+12*flip+4*shake+lookUp*9,
    bank:-2-6*flip+shake*5-4*check+shrug*5,
    look:-41+lookUp*34-5*check+pointer.x*lookUp*10,
    pitch:17+check*13-16*lookUp+lookFloor*10+shake*1.9+pointer.y*lookUp*7,
    roll:3-flip*9-check*9+lookUp*10+shake*.9,
    gx:-.78+lookUp*(.76+pointer.x*.82),gy:.82+lookUp*(pointer.y*.73-.84)
  };
}

export { plan, duration, curve };
