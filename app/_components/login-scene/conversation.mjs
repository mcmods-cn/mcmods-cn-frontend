// The first six IDs keep existing pose and storyboard references stable.
// 0 = skeleton, 1 = enderman, 2 = zombie, 3 = creeper. The first one speaks first.
function line(a,b,first,reply,when='any',heart=false){
  // An optional | marks a natural break on narrow screens.
  const parts=[first,reply];
  return {who:[a,b],text:parts.map(t=>t.replace('|','')),wrap:parts.map(t=>t.indexOf('|')),when,heart};
}
const exchanges=[
  line(0,1,'树下|真凉快！','再种一棵？','day'),
  line(2,3,'新帽子好看吗？','好看！','any',true),
  line(1,2,'要个草方块吗？','我来种橡树！'),
  line(3,2,'看，|萤火虫！','嘘，小点声。','night'),
  line(1,0,'给你留了位置。','一起|乘凉呀！','day'),
  line(0,1,'星星|出来了。','一起看吧！','night',true),

  // 小白和末影人 · 树下的邻居
  line(0,1,'你又|搬家啦？','嗯，一次搬一格。'),
  line(1,0,'草里什么响？','我膝盖，别慌。'),
  line(0,1,'你能瞬移|多远？','刚回来。'),
  line(1,0,'风穿过你肋骨了。','听，|升了个调！'),
  line(0,1,'你掉了点|紫光。','给你留的路标。'),
  line(1,0,'借支箭当路标？','箭头|朝哪儿？'),
  line(0,1,'帮我|搭个屋顶。','这次留三格！'),
  line(1,0,'你弓上系的啥？','防丢的|红线。'),
  line(0,1,'你抱它|多久了？','从它还是泥土起。'),
  line(1,0,'那只狼还跟你？','它在等我|掉骨头。'),
  line(0,1,'要不要|比跳高？','能用瞬移吗？'),
  line(1,0,'给你做了个靶。','画得|真圆！','any',true),

  line(0,1,'你挡住|太阳了。','那我站稳点。','day',true),
  line(1,0,'出来晒晒骨头？','想吃|烤排骨？','day'),
  line(0,1,'那朵云|像羊！','哪朵？都像啊。','day'),
  line(1,0,'苹果卡树上了。','退后，我来射！','day'),
  line(0,1,'树荫|往左跑了！','你也挪一格。','day'),
  line(1,0,'要去湖边吗？','你怕水，我怕晒。','day'),
  line(0,1,'箭靶|怎么绿了？','我给它铺了草。','day'),

  line(0,1,'借你眼睛|照照。','又丢箭了？','night'),
  line(1,0,'你数到第几颗？','你一闪，我忘啦。','night'),
  line(0,1,'星星|掉下来了！','那是萤火虫。','night'),
  line(1,0,'月亮上有个洞。','这回|真不是我！','night'),
  line(0,1,'谁踩断了|树枝？','我站着没动啊。','night'),
  line(1,0,'今晚想去哪儿？','带我去|看极光。','night'),
  line(0,1,'夜里能|看清我？','你白得像盏灯。','night'),
  line(1,0,'还不收弓呀？','等最后|一颗流星。','night'),

  // 末影人和僵尸 · 盖房子、挖矿和四处探险
  line(2,1,'门又被你拆了？','我进不去嘛。'),
  line(1,2,'这块地平吗？','你先把坑填上。'),
  line(2,1,'帮我搬个箱子？','手上这块谁拿？'),
  line(1,2,'往哪儿种树？','上回那坑正好。'),
  line(2,1,'你见过末地龙？','它打呼噜可响。'),
  line(1,2,'想吃点什么？','别再端紫颂果了。'),
  line(2,1,'我迷路了。','跟着紫光走。','any',true),
  line(1,2,'矿车少了谁？','你刚瞬移走了呀。'),
  line(2,1,'你也戴顶帽子？','得先腾出手来。'),
  line(1,2,'带镐子了吗？','带了两把铲子。'),
  line(2,1,'挖到钻石啦！','快垫住下面！'),

  line(1,2,'这边建座桥？','行，别让我游。','day'),
  line(2,1,'天上那是船吗？','云，开得挺快。','day'),
  line(1,2,'你帽子冒烟了？','是村里的烟囱！','day'),
  line(2,1,'麦子熟了吗？','我高，我看看。','day'),
  line(1,2,'花朝哪边开？','朝有太阳那边。','day'),
  line(2,1,'草晒蔫了吧？','浇草，别浇我！','day'),
  line(1,2,'看，村民出门了。','我就远远看一眼。','day'),
  line(2,1,'去沙漠寻宝吗？','先多带几顶帽子。','day'),
  line(1,2,'你在画地图？','嗯，先标片树荫。','day'),

  line(2,1,'远处亮的是什么？','咱家忘关的灯。','night'),
  line(1,2,'要去夜钓吗？','你在岸上收鱼。','night'),
  line(2,1,'你眼睛能关吗？','闭上就迷路啦。','night'),
  line(1,2,'村里都睡了。','那我轻点敲门。','night'),
  line(2,1,'今晚谁守夜？','我守到月亮落。','night',true),
  line(1,2,'山洞里有回声。','我还以为是同乡。','night'),
  line(2,1,'带火把了吗？','左手右手都满了。','night'),
  line(1,2,'月光照到矿口了。','刚好换班！','night'),
  line(2,1,'北边有两点紫光。','我表哥也来了。','night'),

  // 僵尸和苦力怕 · 皮帽、四只脚和湖边的小事
  line(3,2,'这朵红花|送你。','插帽边正好！','any',true),
  line(2,3,'来比谁站得稳。','我多|两条腿哦。'),
  line(3,2,'你走路|好响啊。','鞋里有块砂砾。'),
  line(2,3,'又躲哪儿啦？','你面前|那丛草。'),
  line(3,2,'我也想|戴帽子。','来，低一点头。'),
  line(2,3,'你会跳舞吗？','先迈|哪只脚？'),
  line(3,2,'我捡到张|唱片！','快找个唱片机。'),
  line(2,3,'你会拥抱吗？','我靠过来|就好。','any',true),
  line(3,2,'帽子|缝歪了。','那是我的签名。'),
  line(2,3,'咱俩谁更绿？','得问问|旁边的草。'),
  line(3,2,'你怎么|总伸手？','等你击掌呢。'),

  line(2,3,'帽檐再低点？','路都|看不见啦！','day'),
  line(3,2,'你头上|发芽了！','谁扔的树苗？','day'),
  line(2,3,'刚才那朵云像你。','有四只|脚吗？','day'),
  line(3,2,'我影子|变短了。','该吃午饭了。','day'),
  line(2,3,'花里有只蜜蜂。','它在给花|点名。','day'),
  line(3,2,'草地|有点烫。','轮流抬脚试试。','day'),
  line(2,3,'湖边有只小鸡。','它在追|我脚印！','day'),
  line(3,2,'帽子飞了|咋办？','那就拜托你追啦。','day'),
  line(2,3,'你在看什么？','向日葵|比我高了。','day'),

  line(3,2,'湖里也有|个月亮。','别踩碎了呀。','night'),
  line(2,3,'谁在敲我帽子？','橡树|掉苹果啦。','night'),
  line(3,2,'那颗星|在眨眼。','快眨回去！','night'),
  line(2,3,'听见猫叫没？','我先躲|你后边。','night'),
  line(3,2,'萤火虫|落你头上。','有矿灯了！','night'),
  line(2,3,'听，青蛙开唱了。','我来|打拍子。','night'),
  line(3,2,'灯笼在|水里晃。','有鱼在推它呢。','night'),
  line(2,3,'许了什么愿？','明晚还|一起看。','night',true)
];

// Draw unused conversations in balanced pairs. The two clocks share a short
// history, so returning at sunset doesn't immediately replay a familiar line.
/** @param {Pick<Storage, 'getItem'|'setItem'> | null} store */
function createChatPicker(store=null,random=Math.random){
  const key='mcmods.dialogues.v1.'+exchanges.length;
  const groups=exchanges.map(item=>Math.min(...item.who));
  const pools=['day','night'].map(when=>exchanges.flatMap((item,i)=>
    item.when==='any'||item.when===when?[i]:[]));
  let used=[[],[]],recent=[];
  const valid=(arr,allowed)=>Array.isArray(arr)&&arr.length<=allowed.length&&
    new Set(arr).size===arr.length&&arr.every(i=>allowed.includes(i));
  try{
    const saved=JSON.parse(store?.getItem(key)||'null');
    if(saved&&pools.every((ids,i)=>valid(saved.used[i],ids))&&
        valid(saved.recent,groups.map((_,i)=>i))&&saved.recent.length<=12){
      used=saved.used;recent=saved.recent;
    }
  }catch{} // No storage or a stale save: play from an empty history.
  const pick=items=>items[Math.floor(random()*items.length)];
  return function next(side){
    const ids=pools[side];
    if(used[side].length===ids.length)used[side]=[];
    const seen=used[side];
    const last=groups[recent[recent.length-1]];
    const allowed=id=>groups[id]!==last&&!recent.includes(id);
    const pending=ids.filter(id=>!seen.includes(id));
    let options=pending.filter(allowed);
    // Switching the clock can temporarily block the only remaining pair.
    // Leave their unsaid line in the bag and let the other two talk first.
    if(!options.length)options=ids.filter(allowed);
    const sizes=[0,0,0];
    for(const id of pending)sizes[groups[id]]++;
    const max=Math.max(...options.map(id=>sizes[groups[id]]));
    const chosen=pick(options.filter(id=>sizes[groups[id]]===max));
    if(!seen.includes(chosen))seen.push(chosen);
    recent=[...recent,chosen].slice(-12);
    try{store?.setItem(key,JSON.stringify({used,recent}))}catch{}
    return chosen;
  };
}

const chatLength=5550;
function chatEase(a,b,t){let u=Math.max(0,Math.min(1,(t-a)/(b-a)));return u*u*(3-2*u)}
function chatAct(chat,id){
 if(!chat)return null;
 const spec=exchanges[chat.pair];if(!spec)return null;
 const ix=spec.who.indexOf(id);if(ix<0)return null;
 const target=spec.who[1-ix],side=Math.sign(target-id),t=chat.elapsed;
 const u=t-ix*132,engage=chatEase(0,545,u)*(1-chatEase(4880,5530,u+ix*132))*(chat.strength??1);
 if(engage<.001)return null;
 const begin=ix===0?504:2660,end=ix===0?2380:4640;
 const intensity=chatEase(begin,begin+170,t)*(1-chatEase(end-188,end,t))*engage;
 const h=[301,224,274,379];
 const pitch=Math.atan2(h[target]-h[id],260)*180/Math.PI;
 const nod=(start,duration)=>Math.sin(Math.PI*Math.max(0,Math.min(1,(t-start)/duration)))**2;
 const listen=ix===0?(nod(3330,395)+nod(4200,370)):(nod(1400,464)+nod(2010,325));
 const beat=Math.sin((t-begin)*.017)+.3*Math.sin((t-begin)*.029);
 const mouth=intensity*Math.max(0,Math.sin((t-begin)*.022)+.2);
 return {side,amount:engage,speaking:intensity,open:Math.min(1,mouth),nod:listen,
   yaw:side*(id===1?50:54),pitch:pitch*.95+listen*9+intensity*beat*3.2,
   roll:side*(-3.6+listen*4+intensity*1.8*beat),bubble:chat.lines?.[ix] || spec.text[ix],wrap:chat.lines?.[ix]===spec.text[ix]?spec.wrap[ix]:-1,
   heart:ix===1&&spec.heart,local:t-begin};
}
function speech(c,L,pose,night){
 if(!pose.chat||pose.privacy>.001||pose.lean>.05)return;
 const {x,y,s,w,small,cardX}=L;
 for(let id=0;id<4;id++){
   const a=chatAct(pose.chat,id);
   if(!a||a.speaking<.01)continue;
   const hx=x+([293,563,832,1114][id]+a.side*16)*s;
   const hy=y+[208,115,152,283][id]*s;
   const pixel=Math.max(small?2:2.5,4.9*s);
   const fs=Math.max(small?13:14,24*s);
   c.save();c.font='bold '+fs+'px "Microsoft YaHei UI","PingFang SC","Microsoft YaHei",sans-serif';
   const padding=fs*1.4,heartW=a.heart?fs*1.23:0;
   const roundWidth=width=>Math.ceil((width+padding)/pixel)*pixel;
   // Narrow phones have little space between the outer two speakers and
   // their taller neighbours. Break at a pause where possible.
   const startX=id===3?x+946*s:6;
   const edgeX=id===0?x+438*s:(small?w:cardX)-6;
   let rows=[a.bubble];
   if(roundWidth(c.measureText(a.bubble).width+heartW)>edgeX-startX){
     const pause=a.bubble.search(/[，。！？、]/);
     const mid=Math.ceil(a.bubble.length/2);
     const spaces=Array.from(a.bubble.matchAll(/ /g),m=>m.index);
     const cut=a.wrap>0?a.wrap:pause>=2&&pause<a.bubble.length-2?pause+1:
       spaces.sort((a,b)=>Math.abs(a-mid)-Math.abs(b-mid))[0]??mid;
     rows=[a.bubble.slice(0,cut).trim(),a.bubble.slice(cut).trim()];
   }
   const bw=Math.min(edgeX-startX,roundWidth(Math.max(...rows.map((row,i)=>c.measureText(row).width+(i===rows.length-1?heartW:0)))));
   const bh=Math.round(fs*(rows.length===2?3.19:1.98)/pixel)*pixel;
   const left=Math.max(startX,Math.min(hx-bw*.5+a.side*17*s,edgeX-bw));
   const bottom=hy-pixel*3;
   const offset=(1-a.speaking)*8*s+Math.sin(a.local*.004)*1.7*s;
   c.translate(Math.round(left),Math.round(bottom-bh+offset));c.globalAlpha=a.speaking;
   const edge=night>.56?'#081a32':'#1b3e2c',fill=night>.56?'#f0f8ff':'#fffcec';
   const step=pixel;
   function panel(d,color,dy){
     const v=step;
     c.fillStyle=color;
     c.fillRect(d,dy+2*v,bw-2*d,bh-4*v);
     c.fillRect(v+d,dy+v,bw-2*(v+d),bh-2*v);
     c.fillRect(2*v,dy+d,bw-4*v,bh-2*d);
     let tail=Math.min(bw-7*v,Math.max(v*2,hx-left-2.5*v));
     for(let j=0;j<3;j++)c.fillRect(tail+(a.side<0?j*v:0)+d,dy+bh-v+j*v,(5-j)*v-d*2,v*1.04);
     if(d===0)c.fillRect(tail+(a.side<0?3*v:0),dy+bh+2*v,2*v,v);
   }
   panel(0,'#08131b45',pixel*.8);panel(0,edge,0);panel(Math.max(1.5,pixel*.66),fill,0);
   c.fillStyle='#132f25';c.textBaseline='middle';c.textAlign='center';
   if(a.local<295){
     for(let i=0;i<3;i++){let d=pixel*1.32;
       c.fillRect(bw/2+(i-1)*3.25*pixel-d/2,bh/2-d/2-Math.max(0,Math.sin(a.local*.022-i*1.9))*pixel,d,d)}
   }else{
     const lineY=i=>bh*.51+(i-(rows.length-1)*.5)*fs*1.21;
     rows.forEach((row,i)=>c.fillText(row,bw*.5-(i===rows.length-1?heartW*.5:0),lineY(i),bw-padding-(i===rows.length-1?heartW:0)));
     if(a.heart){
       const last=rows.length-1;
       const size=fs/8.4,ox=bw*.5+(Math.min(bw-padding-heartW,c.measureText(rows[last]).width)-heartW)*.5+fs*.19,oy=lineY(last)-3.5*size;
       ['0110110','1221221','1322221','1222221','0122210','0012100','0001000'].forEach((row,j)=>[...row].forEach((ch,i)=>{
         if(ch!=='0'){c.fillStyle=['','#ac2046','#ef4354','#ffac98'][+ch];c.fillRect(ox+i*size,oy+j*size,size+.25,size+.25)}
       }));
     }
   }
   c.restore();
 }
}

export { exchanges, createChatPicker, chatLength, chatEase, chatAct, speech };
