// All traffic dimensions in metres. Front = -Z. Positive s runs down the motorway.
import * as T from 'three';
import {road as centerline,slope,playerLimit} from './drive.js';
import {createPursuit} from './pursuit.js';
import {probeFaces,probeHeight} from './probe.js';

const lanes = [-5.55, -1.85, 1.85, 5.55];
const cruise = [25, 34.5, 30.8, 23];
const capacity = 34, limit = capacity+3;
const frontRange = 495, rearRange = 404;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const mix = (a,b,t) => a+(b-a)*t;
const smooth = t => t*t*(3-2*t);
const P = Math.PI;
// Only the two licensed Sketchfab downloads. Each classic uses its own
// original mesh and colour map; the Toyota has configurable paint.
const fleet = [
  {name:'altezza',l:4.59,w:1.73,h:1.37,wb:2.67,r:.314},
  {name:'zhiguli',texture:'zhiguli-gray.png',l:4.12,w:1.61,h:1.43,wb:2.47,r:.304},
  {name:'zhiguli-blue',texture:'zhiguli-blue.png',l:4.25,w:1.61,h:1.43,wb:2.47,r:.304},
  {name:'zhiguli-green',texture:'zhiguli-green.png',l:4.18,w:1.61,h:1.43,wb:2.47,r:.304},
  {name:'zhiguli-red',texture:'zhiguli-red.jpg',l:4.18,w:1.61,h:1.43,wb:2.47,r:.304}
];
const paints = [0xdadcd8,0x696f75,0x283446,0x161a22,0xaaa59c,0xc8bba2,
  0xb0b8be,0x3a5161,0x912a21,0x616068,0x28332f,0xe1ddd3,0x414955,0x214774].map(v=>new T.Color(v));

// A world-space swept separating-axis test, using the same heading and road
// offset as the renderer. Rotation over one fixed step is resolved by testing
// the new orientation and the least penetration when a corner has swung in.
function contact(ps,px,yaw,oldS,oldX,c,staticOnly=false){
  const ds=ps-c.s,dx=px-c.x;
  if(Math.abs(ds)>7 || Math.abs(dx)>4.65)return null;
  const gradient=slope(ps);
  const a=Math.atan(gradient)+yaw,b=Math.atan((centerline(c.s+1)-centerline(c.s-1))*.5)+c.angle;
  const ax=Math.sin(a),az=Math.cos(a),bx=Math.sin(b),bz=Math.cos(b);
  const wsx=dx+centerline(ps)-centerline(c.s);
  const wasX=staticOnly?wsx:oldX-c.lastX+centerline(oldS)-centerline(c.lastS);
  const wasS=staticOnly?ds:oldS-c.lastS;
  let entry=-Infinity,exit=1,shallow=Infinity,along=false,shift=0;
  for(let k=0;k<4;k++){
    const nx=k===0?az:k===1?ax:k===2?bz:bx;
    const ns=k===0?-ax:k===1?az:k===2?-bx:bz;
    const radius=2.477*Math.abs(ax*nx+az*ns)+1.03*Math.abs(az*nx-ax*ns)
      +.5*(c.spec.l*Math.abs(bx*nx+bz*ns)+c.spec.w*Math.abs(bz*nx-bx*ns));
    const d=wsx*nx+ds*ns,old=wasX*nx+wasS*ns,v=d-old;
    const near=radius-Math.abs(d);
    if(Math.abs(v)<1e-10 && near<=0)return null;
    const t0=Math.abs(v)<1e-10?-Infinity:(-Math.sign(v)*radius-old)/v;
    const t1=Math.abs(v)<1e-10?Infinity:(Math.sign(v)*radius-old)/v;
    exit=Math.min(exit,t1);
    const entering=t0>=0&&t0>entry;
    if(entering||(entry<0&&near<shallow)){
      along=(k&1)===1;
      const sign=entering?-Math.sign(v):Math.sign(d)||1;
      const denom=along?ns+gradient*nx:nx;
      shift=(sign*(radius+(along?.075:.026))-d)/denom;
    }
    shallow=Math.min(near,shallow);
    entry=Math.max(entry,t0);
    if(Math.max(0,entry)>exit)return null;
  }
  return {along,shift};
}

// Car following with two-lane reservations. A merger occupies both lanes until
// the rear axle has cleared the markings. No random teleports in front of the player.
export function createTrafficSimulation() {
  const chase=createPursuit(), {mission}=chase;
  const cars = Array.from({length:limit}, (_,id)=>({id,active:false,s:0,x:0,speed:0}));
  const civilians=cars.slice(0,capacity);
  function target(){return cars[capacity+mission.stage-1];}
  let seed,previousS,previousX,first,elapsed;
  const ordered=[];
  function rand(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;}
  function reset(mode='chase'){
    chase.reset(mode);
    seed=0xc02025; previousS=previousX=null; first=true; elapsed=0;
    for(const c of cars)c.active=c.marked=c.secured=false;
  }
  reset();
  function launch(p){
    const c=target(), plan=chase.contract, lane=plan.lane;
    let pos=p.s+(mission.stage===1?165:314);
    // Keep a clear entry and a small stretch to accelerate before the
    // next queue. Never relocate an existing vehicle into the camera.
    for(let i=0;i<18;i++){
      if(!cars.some(a=>a.active && occupies(a,lane) && Math.abs(a.s-pos)<37))break;
      pos+=14;
    }
    Object.assign(c,{
      active:true,marked:true,secured:false,_ahead:false,dir:1,
      s:pos,lastS:pos,x:lanes[lane],lastX:lanes[lane],lane,to:lane,
      type:0,spec:fleet[0],speed:plan.pace*.79,vx:0,offset:0,accel:0,
      brake:0,heat:0,indicator:0,angle:0,steer:0,paint:new T.Color(plan.paint),
      change:0,cool:.4,roll:0,impact:0,offsetX:0,phase:.85*mission.stage
    });
    mission.gap=pos-p.s;mission.x=c.x;
  }
  function spawn(c,p,n,total,initial){
    // Keep a balanced population when the opposite carriageway streams
    // through the visible window much faster than a queue of overtakes.
    const dir=c.id%2?-1:1;
    const firstLane=dir>0?0:2;
    let lane=firstLane+Math.floor(c.id/2)%2, pos=0;
    for(let attempt=0; attempt<64; attempt++){
      if(attempt) lane=firstLane+Math.floor(2*rand());
      if(initial) {
        const queue=Math.max(1,Math.ceil(total*.61));
        pos=(n<queue ? 48+n*(frontRange-73)/queue+rand()*10 :
          -32-(n-queue)*(rearRange-46)/Math.max(1,total-queue)-rand()*9);
        if(n<2 && !attempt){lane=n?3:0;pos=52+n*56}
        if(attempt)pos=(rand()<.61?33+rand()*(frontRange-38):-32-rand()*(rearRange-36));
        if(lane===1 && pos>0 && pos<150)continue;
      }else{
        // Advancing players consume traffic ahead, slow players let vehicles enter behind.
        const behind=dir>0 && (p.speed<cruise[lane]-1 || (p.speed<cruise[lane]+2 && rand()<.45));
        pos=behind?-rearRange+rand()*24:frontRange-rand()*62;
      }
      pos+=p.s;
      let ok=true;
      for(const a of cars){
        if(a.active && occupies(a,lane) && Math.abs(a.s-pos)<(initial?32:23)) {ok=false;break;}
      }
      if(!ok) continue;
      const type=(n<6&&initial)?[0,0,2,3,4,1][n]:(rand()<(lane<2?.58:.32)?0:1+Math.floor(rand()*4));
      const spec=fleet[type],offset=rand()*5.6-2.8;
      // A rear entrant must already have been slowing for a parked player.
      const closingDistance=dir*(p.s-pos)>0&&Math.abs(lanes[lane]-p.x)<2.1?dir*(p.s-pos):Infinity;
      const speed=dir*Math.max(0,Math.min(cruise[lane]+offset,p.speed*dir+Math.sqrt(10*Math.max(0,closingDistance-9))));
      Object.assign(c,{active:true,dir,_ahead:false,s:pos,lastS:pos,x:lanes[lane],lastX:lanes[lane],lane,to:lane,
        type,spec,speed,vx:0,offset,accel:0,brake:0,heat:0,indicator:0,angle:0,steer:0,
        paint:initial&&n===0?paints[8]:paints[Math.floor(rand()*paints.length)],
        change:0,cool:rand()*4+.8,roll:0,impact:0,offsetX:0,phase:rand()*6.28});
      return true;
    }
    return false;
  }
  function occupies(a,lane){return a.lane===lane || a.to===lane;}
  function clear(c,lane,p) {
    if(lane<0 || lane>3 || (lane<2)!==(c.dir>0))return false;
    for(const a of cars) {
      if(a===c||!a.active||!occupies(a,lane))continue;
      const gap=c.dir*(a.s-c.s), closing=c.dir*(a.speed-c.speed)*(c.marked||c.impact>0?1.47:3.3);
      if(gap<17+Math.max(0,-closing) && gap> -14-Math.max(0,closing))return false;
    }
    const gap=c.dir*(p.s-c.s), closing=c.dir*(p.speed-c.speed)*3.3;
    if(gap<20+Math.max(0,-closing)&&gap> -18-Math.max(0,closing)
        && Math.abs(p.x-lanes[lane])<2.8) return false;
    // A fast player on a converging lane must not be cut off from just ahead.
    if(gap<=0 && gap> -24-Math.max(0,closing) && Math.abs(c.x-p.x)<2.55 && c.impact===0)return false;
    return true;
  }
  function follow(c,p,dt){
    const dir=c.dir, v=dir*c.speed;
    const wanted=c.marked?chase.pace(c,p):cruise[c.to]+c.offset;
    let gap=Infinity,lead=0;
    for(const a of cars){
      if(!a.active || a===c || dir*(a.s-c.s)<=0 || (!occupies(a,c.to)&&!occupies(a,c.lane)))continue;
      const g=dir*(a.s-c.s)-(c.spec.l+a.spec.l)*.5;
      if(g<gap){gap=g;lead=dir*a.speed;}
    }
    if(dir*(p.s-c.s)>0 && (Math.abs(p.x-c.x)<2.14||Math.abs(p.x-lanes[c.to])<1.96)){
      const g=dir*(p.s-c.s)-(c.spec.l+4.98)*.5;
      if(g<gap){gap=g;lead=dir*p.speed;}
    }
    c.cool-=dt;
    const dodge=c.marked?chase.evade(c,p,dt):0;
    if(c.to===c.lane && !c.secured && (c.cool<=0||dodge)){
      if(dodge && clear(c,c.lane+dodge,p))c.to+=dodge;
      else if(dodge && clear(c,c.lane-dodge,p))c.to-=dodge;
      else if(c.impact>0 && (gap>25||v<2) && clear(c,c.lane+1,p))c.to++;
      else if(c.impact>0 && (gap>25||v<2) && clear(c,c.lane-1,p))c.to--;
      else if(gap<Math.max(44,v*2.35) && lead<wanted-1.25 && clear(c,c.lane+dir,p))c.to+=dir;
      else if(gap<(c.marked?112:60) && lead<(c.marked?wanted:8) && clear(c,c.lane-dir,p))c.to-=dir;
      else if(gap>90 && c.offset<.8 && rand()<.13 && clear(c,c.lane-dir,p))c.to-=dir;
      if(c.to!==c.lane){
        c.change=c.marked?-.32:-.62;
        c.duration=c.marked?1.55-.115*mission.stage:2.75+rand()*.72;
        c.indicator=dir*(c.to-c.lane);
      }
      c.cool=.54+rand()*.34;
    }
    if(c.to!==c.lane){
      // A sudden stop ahead can invalidate an earlier lane reservation.
      // Hold the shoulder of the merge until the crossing vehicle clears,
      // rather than moving a queue several metres backwards in one frame.
      const obstructed=c.change<c.duration*.5 && cars.some(a=>a!==c &&
        a.active && occupies(a,c.to) && Math.abs(a.s-c.s)<8);
      if(!obstructed)c.change+=dt;
      if(c.change>=c.duration){
        c.lane=c.to;c.cool=c.marked?.64:4+rand()*4;c.indicator=0;
      }
    }
    c.offsetX*=Math.exp(-dt*1.42);
    const laneCenter=c.to===c.lane?lanes[c.lane]:mix(lanes[c.lane],lanes[c.to],smooth(clamp(c.change/c.duration,0,1)));
    c.x=laneCenter+c.offsetX;
    c.vx=(c.x-c.lastX)/dt;
    const heading=Math.atan2(dir*c.vx,Math.max(7,v));
    const command=Math.atan((heading-c.angle)*c.spec.wb/(dt*Math.max(4,v)));
    c.steer+=(clamp(command,-.34,.34)-c.steer)*(1-Math.exp(-dt*9));
    c.angle=heading;
    const safe=3.25+Math.max(0,v*(c.marked?.65:1.17)+v*(v-lead)/(c.marked?11:5.7));
    const pull=c.marked?6.45:2.35;
    const targetAcc=c.secured?-Math.min(30,v/Math.max(.15,mission.next-.17)):
      clamp(pull*(1-Math.pow(v/wanted,4)-Math.pow(safe/Math.max(gap,.55),2)),c.marked?-11:-9,pull);
    c.accel+=(targetAcc-c.accel)*(1-Math.exp(-dt*(targetAcc< -4?18:4)));
    c.speed=dir*Math.max(0,v+c.accel*dt);
    c.brake=c.secured?1:clamp((-c.accel-.55)/4,0,1);
    c.heat=clamp(c.heat+dt*(c.brake*v*.008-.08*c.heat),0,1);
    c.impact=Math.max(0,c.impact-dt);
    c.s+=c.speed*dt;
    c.roll=(c.roll-dir*c.speed*dt/c.spec.r)%(2*P);
  }
  function step(dt,p,density=.5){
    if(!(dt>0)) return null;
    if(previousS!==null && Math.abs(p.s-previousS)>40)reset(mission.mode);
    if(mission.status==='won'||mission.status==='lost')return null;
    if(chase.prepare(dt) || (first&&mission.mode==='chase'))launch(p);
    elapsed+=dt;
    const total=Math.round(clamp(density,0,1)*capacity);
    let count=0;
    for(const c of cars){
      if(!c.marked && (c.s-p.s>frontRange+6 || p.s-c.s>rearRange+6))c.active=false;
      if(c.active && c.id<capacity)count++;
    }
    while(count>total){
      let far=null;
      for(const c of civilians) if(c.active&&(!far||Math.abs(c.s-p.s)>Math.abs(far.s-p.s)))far=c;
      far.active=false;count--;
    }
    const initial=first;
    if(count<total && (initial || elapsed>.24)){
      for(const c of civilians){
        if(count>=total)break;
        if(!c.active && spawn(c,p,count,total,initial))count++;
        else if(!c.active)break;
      }
      elapsed=0;
    }
    first=false;
    for(const c of cars)if(c.active){c.lastS=c.s;c.lastX=c.x;}
    for(const c of cars)if(c.active)follow(c,p,dt);
    // Resolve fronts before followers, so one hard stop propagates down a queue.
    ordered.length=0;
    for(const c of cars)if(c.active)ordered.push(c);
    ordered.sort((a,b)=>b.dir*b.lastS-a.dir*a.lastS);
    for(let i=0;i<ordered.length;i++){
      const c=ordered[i];
      const dir=c.dir;
      if(dir*(c.lastS-(previousS??p.s))<0 && p.speed*dir>=0 && p.speed*dir<.8 && Math.abs(c.x-p.x)<2.06){
        const stop=p.s-dir*((c.spec.l+4.98)*.5+1.95);
        if(dir*(c.s-stop)>0){c.s=dir*Math.max(dir*c.lastS,dir*stop);c.speed=0;c.brake=1;}
      }
      for(let j=0;j<i;j++){
        const a=ordered[j];
        if(a.dir!==dir||Math.abs(c.x-a.x)>2.08)continue;
        const end=a.s-dir*(.5*(a.spec.l+c.spec.l)+.5);
        if(dir*(c.s-end)>0){c.s=end;c.speed=dir*Math.min(dir*c.speed,dir*a.speed);c.brake=1;}
      }
    }
    let event=null,px=p.x,ps=p.s,vel=p.speed,vx=p.vx||0,rivalImpact=0;
    const limitX=playerLimit(p.yaw||0);
    let minX=-limitX,maxX=limitX;
    // At a dead stop, two opposed bumpers would cancel all tyre force
    // every fixed step. Retain a little lateral scrub while the driver
    // holds both throttle and steering. A parked car cannot slide by itself.
    if(Math.abs(vel)<3 && p.throttle>.2 && Math.abs(p.steerInput)>.1 && p.hand<.2){
      for(const c of ordered)if(c.impact>0 && Math.abs(c.speed)<2 &&
          Math.abs(c.s-ps)<6.4 && Math.abs(c.x-px)<2.13){
        px=clamp(px+1.78*p.steerInput*p.throttle*dt,minX,maxX);
        event={speed:vel,vx,x:px,s:ps,intensity:0};
        break;
      }
    }
    for(const c of cars)if(c.active){
      const hit=contact(ps,px,p.yaw||0,previousS??p.s,previousX??p.x,c);
      if(!hit)continue;
      c._ahead=false;
      let intensity=0;
      if(hit.along){
        ps+=hit.shift;
        if(c.dir<0){
          intensity=Math.abs(vel-c.speed)/28;
          c.speed=vel=0;c.brake=1;c.cool=0;
        }else if(hit.shift<0){
          const delta=Math.max(0,vel-c.speed);
          if(delta>0){vel=Math.max(0,c.speed-delta*(c.marked?.05:.19)); c.speed+=Math.min(4,delta*.11);}
          if(c.impact<=0)c.cool=0;
          intensity=delta/30;
        }else{
          const delta=Math.max(0,c.speed-vel);
          c.speed=Math.max(0,vel-1);c.brake=1;
          vel=vel<0?0:vel+Math.min(3,delta*.15);intensity=delta/22;
        }
      }else{
        const sign=Math.sign(hit.shift);
        // Never resolve a second contact back into the first vehicle, nor past
        // the guardrail. The adjacent car takes the remaining lateral impulse
        // and eases back into its lane once clear.
        const corrected=clamp(px+hit.shift,minX,maxX);
        const displaced=corrected-px-hit.shift;
        c.offsetX+=displaced;
        c.x+=displaced;
        px=corrected;
        if(sign>0)minX=px;else maxX=px;
        const rel=Math.max(0,sign*(c.vx-vx));
        intensity=(rel+Math.abs(vel-c.speed)*.07)/11;
        vx=sign*(Math.min(4,rel*.36)+.75)+c.vx;
        if(c.impact<=0)vel*=.961;
      }
      if(c.marked && c.impact<=0)rivalImpact=intensity;
      const blow=c.impact>0||intensity<.064?0:clamp(intensity,0,1)
      const dominant=blow>(event?.intensity||0)
      const direction=Math.sign(hit.shift)
      event={speed:vel,vx,x:px,s:ps,intensity:Math.max(event?.intensity||0,blow),
        fore:dominant?(hit.along?direction:0):(event?.fore||0),
        side:dominant?(hit.along?0:direction):(event?.side||0)};
      c.impact=1.28;
    }
    // A displacement can close a gap to an earlier car that was just clear
    // in the sweep. Separate that car without a second impulse to the player.
    if(event)for(const c of ordered){
      const residual=contact(ps,px,p.yaw||0,ps,px,c,true);
      if(!residual)continue;
      if(residual.along)c.s-=residual.shift;
      else {c.x-=residual.shift;c.offsetX-=residual.shift;}
      c._ahead=false;c.impact=1.28;
    }
    if(mission.mode==='chase')chase.track(dt,p,target(),px,ps,rivalImpact);
    previousS=ps;previousX=px;
    return event;
  }
  return {cars,step,reset,mission,get target(){return mission.mode==='chase'?target():null;}};
}

// One indexed body per silhouette. panel encodes PBR/lighting roles rather than
// incurring a separate draw for every window, spoke, brake disc and lamp.
class Shell {
  constructor(){this.p=[];this.n=[];this.r=[];this.uv=[];this.idx=[];}
  vertex(x,y,z,role,nx,ny,nz,u=0,v=0){
    this.p.push(x,y,z);this.n.push(nx,ny,nz);this.uv.push(u,v);this.r.push(role);
  }
  quad(a,b,c,d,role){
    const i=this.r.length;
    const u=new T.Vector3(b[0]-a[0],b[1]-a[1],b[2]-a[2]);
    const v=new T.Vector3(d[0]-a[0],d[1]-a[1],d[2]-a[2]);
    u.cross(v).normalize();
    for(const t of [a,b,c,d])this.vertex(...t,role,u.x,u.y,u.z);
    this.idx.push(i,i+1,i+2,i,i+2,i+3);
  }
  box(x,y,z,w,h,l,role){
    const a=x-w*.5,b=x+w*.5,c=y-h*.5,d=y+h*.5,e=z-l*.5,f=z+l*.5;
    this.quad([a,c,f],[b,c,f],[b,d,f],[a,d,f],role);
    this.quad([b,c,e],[a,c,e],[a,d,e],[b,d,e],role);
    this.quad([a,d,f],[b,d,f],[b,d,e],[a,d,e],role);
    this.quad([b,c,f],[a,c,f],[a,c,e],[b,c,e],role);
    this.quad([b,c,f],[b,c,e],[b,d,e],[b,d,f],role);
    this.quad([a,c,e],[a,c,f],[a,d,f],[a,d,e],role);
  }
  geometry(){
    const g=new T.BufferGeometry();
    g.setAttribute('position',new T.Float32BufferAttribute(this.p,3));
    g.setAttribute('normal',new T.Float32BufferAttribute(this.n,3));
    g.setAttribute('uv',new T.Float32BufferAttribute(this.uv,2));
    g.setAttribute('panel',new T.Float32BufferAttribute(this.r,1));
    g.setIndex(this.idx);
    return g;
  }
  read(data){
    const view=new DataView(data),n=view.getUint32(0,true);
    for(let i=0;i<n;i++){
      const o=i*14+4;
      this.vertex(view.getInt16(o,true)*.0001,view.getInt16(o+2,true)*.0001,view.getInt16(o+4,true)*.0001,
        view.getUint8(o+9),view.getInt8(o+6)/127,view.getInt8(o+7)/127,view.getInt8(o+8)/127,
        view.getInt16(o+10,true)*.0001,view.getInt16(o+12,true)*.0001);
    }
    this.idx.push(...new Uint16Array(data,n*14+4));
    return this;
  }
}
function plate(s,x,y,z,w,type,far){
  s.box(x,y,z,w,.126,.018,14);
  if(far)return;
  s.box(x-w*.44,y,z+.011,w*.102,.121,.005,15);
  const serial=['TE 8874','UA 2107','AU 2104','CT 2105','HL 2103'][type];
  const bars={' ':0,0:119,1:36,2:93,3:109,4:46,5:107,6:123,7:37,8:127,9:111,
    A:63,C:83,E:91,H:62,J:116,K:58,L:82,R:26,T:90,U:118};
  for(let i=0;i<7;i++){
    const dx=x+w*(-.325+i*.122);
    const size=w*.065;
    const bits=bars[serial[i]];
    for(let j=0;j<7;j++) if(bits&(1<<j)){
      const vertical=j%3!==0;
      const px=vertical?dx+((j%3)-1.5)*size:dx;
      const py=y+[.033,.016,.016,0,-.016,-.016,-.033][j];
      const hw=vertical?.0035:size*.5,hh=vertical?.016:.0035;
      s.quad([px-hw,py-hh,z+.010],[px+hw,py-hh,z+.010],[px+hw,py+hh,z+.010],[px-hw,py+hh,z+.010],3);
    }
  }
}
function importedBody(data,type,far){
  const s=new Shell().read(data);
  if(type===0){
    plate(s,0,.67,2.186,.318,type,far);
    s.box(0,.29,-2.281,.31,.141,.021,14);
    s.box(0,1.007,1.743,.326,.018,.027,13);
    for(const side of [-1,1]){
      s.box(side*.539,.611,2.162,.125,.028,.015,side<0?7:8);
      s.box(side*.631,.673,2.134,.115,.027,.022,13);
    }
  }else{
    const blue=type===2;
    plate(s,0,blue?.677:.599,blue?2.032:2.033,.503,type,far);
    for(const side of [-1,1]){
      s.box(side*(blue?.702:.514),blue?.658:.595,blue?2.019:2.049,blue?.141:.217,.109,.021,6);
      s.box(side*(blue?.75:.608),blue?.658:.595,blue?2.031:2.061,.041,.092,.011,side<0?7:8);
      if(type===4){
        const base=s.r.length;
        for(let j=0;j<16;j++){
          const a=j*P/8;
          s.vertex(side*.597+.079*Math.cos(a),.618+.079*Math.sin(a),-1.989,5,0,0,-1);
          if(j>=2)s.idx.push(base,base+j,base+j-1);
        }
      }else s.box(side*.574,.615,-1.956,.218,.121,.067,5);
    }
  }
  return s.geometry();
}
// One local unit radius, +X is the outboard side. Disc sits behind the spokes.
function wheelGeometry(far){
  const s=new Shell(),segments=far?10:24;
  const ring=(x0,r0,x1,r1,role,n=segments)=>{
    const xy=(x,r,j)=>[x,r*Math.cos(j*P*2/n),r*Math.sin(j*P*2/n)];
    for(let i=0;i<n;i++)s.quad(xy(x0,r0,i),xy(x1,r1,i),xy(x1,r1,i+1),xy(x0,r0,i+1),role);
  };
  ring(-.33,.965,.252,1,3);
  ring(.252,1,.33,.901,3);
  ring(.33,.901,.33,.698,3);
  ring(.33,.698,.317,.631,4);
  ring(.317,.631,.174,.631,3);
  ring(.16,.632,.16,.01,9);
  ring(.317,.185,.317,.001,4,far?8:16);
  const spokes=far?5:10;
  for(let i=0;i<spokes;i++){
    const a=i*2*P/spokes, v=(r,b)=>[.309,r*Math.cos(a+b),r*Math.sin(a+b)];
    s.quad(v(.14,-.261),v(.673,-.102),v(.673,.041),v(.14,.249),4);
  }
  return s.geometry();
}
function surface(map,street){
  const material=new T.MeshStandardMaterial({
    map,roughness:.33,metalness:.32,side:T.DoubleSide,envMapIntensity:.91
  });
  material.customProgramCacheKey=()=>map?'traffic:textured':'traffic:metallic';
  material.onBeforeCompile=shader=>{
    shader.uniforms.liveStreet=street;
    shader.vertexShader=`
      attribute float panel;
      attribute vec4 pigment;
      attribute vec4 lighting;
      varying vec3 vBase;
      varying vec3 vFlux;
      varying vec2 vFinish;
      varying float vPaintMap;
      `+shader.vertexShader.replace('#include <begin_vertex>',`
        #include <begin_vertex>
        // Surface roughness and metalness are independent for every painted part.
        int k=int(panel+0.5);
        vBase=pigment.rgb;
        vFinish=vec2(.245,.44);
        vPaintMap=k==12?1.:0.;
        vFlux=vec3(0.);
        if(k==2){vBase=vec3(.013,.023,.031);vFinish=vec2(.126,.48);}
        if(k==3){vBase=vec3(.010,.011,.013);vFinish=vec2(.66,0.);}
        if(k==4){vBase=vec3(.53,.525,.51);vFinish=vec2(.265,.79);}
        if(k==5){vBase=vec3(.45,.5,.54);vFlux=vec3(1.88,2.04,2.29)*min(lighting.x,1.);vFinish=vec2(.118,.42);}
        if(k==6||k==11||k==13){
          vBase=vec3(.205,.003,.006);vFinish=vec2(.16,.34);
          float dim=k==13?0.:k==11?.21:.53;
          vFlux=vec3(1.,.009,.003)*(dim*(.63+.37*min(1.,lighting.x)+2.1*max(.0,lighting.x-1.))+(k==11?.12:3.6)*lighting.y);
        }
        if(k==7||k==8){
          vBase=vec3(.193,.061,.004);
          vFlux=vec3(2.9,.723,.018)*(lighting.z>1.5?1.:(k==7?max(-lighting.z,0.):max(lighting.z,0.)));
        }
        if(k==9){
          vBase=vec3(.054,.048,.045);vFinish=vec2(.46,.54);
          vFlux=vec3(2.8,lighting.w*1.06,.033)*smoothstep(.22,1.,lighting.w);
        }
        if(k==12){vBase=vec3(1.);vFinish=vec2(.388,.17);}
        if(k==16){vBase=vec3(.014,.014,.017);vFinish=vec2(.19,.57);vFlux=pigment.rgb*.74;}
        if(k==14){vBase=vec3(.764,.738,.66);vFinish=vec2(.385,.115);}
        if(k==15){vBase=vec3(.002,.049,.217);vFinish=vec2(.41,.14);}
        // Contact occlusion along rocker panels and undersides.
        if(k!=9)vBase*=mix(.58,1.,smoothstep(.12,.65,position.y));
      `);
    shader.fragmentShader=`
      uniform samplerCube liveStreet;
      varying vec3 vBase;
      varying vec3 vFlux;
      varying vec2 vFinish;
      varying float vPaintMap;
      `+shader.fragmentShader
        .replace('#include <color_fragment>',`
          #include <color_fragment>
          diffuseColor.rgb = mix(vec3(1.),diffuseColor.rgb,vPaintMap)*vBase;
        `)
        .replace('#include <metalnessmap_fragment>',`
          #include <metalnessmap_fragment>
          metalnessFactor = vFinish.y;
          roughnessFactor = vFinish.x;
          totalEmissiveRadiance += vFlux;
        `)
        .replace('#include <fog_fragment>',`
          #include <fog_fragment>
          #ifdef FOG_EXP2
            gl_FragColor.rgb=mix(gl_FragColor.rgb,fogColor,smoothstep(1.,1.37,vFogDepth*fogDensity));
          #endif
        `)
        .replace('#include <opaque_fragment>',`
          // Reuse the moving street probe on nearby glossy panels. Its
          // sampler is detached during the six capture views.
          if(textureSize(liveStreet,0).x>1 && vFinish.x<.4 && dot(vFlux,vFlux)<.001){
            float distanceFade=1.-smoothstep(10.,42.,length(vViewPosition));
            float glass=1.-smoothstep(.126,.21,vFinish.x);
            float paint=1.-smoothstep(.25,.29,vFinish.x);
            float mask=max(paint,vPaintMap*.58)*distanceFade;
            if(mask>.005){
              vec3 view=normalize(vViewPosition);
              vec3 ray=inverseTransformDirection(reflect(-view,normal),viewMatrix);
              vec3 streetLight=textureLod(liveStreet,ray,mix(2.1,1.1,glass)+1.8*(1.-distanceFade)).rgb;
              float rim=pow(1.-clamp(dot(normal,view),0.,1.),4.);
              float coat=mix(.069,.21,glass)+.59*rim;
              outgoingLight=mix(outgoingLight,streetLight,mask*coat);
            }
          }
          #include <opaque_fragment>
        `);
  };
  return material;
}
function batch(scene,geometry,material,max,name){
  const mesh=new T.InstancedMesh(geometry,material,max);
  geometry.computeBoundingBox();
  const bounds=new T.Box3();
  let faces=0,probeX=0;
  mesh.name=name;
  const pigment=new T.InstancedBufferAttribute(new Float32Array(4*max),4);
  const lighting=new T.InstancedBufferAttribute(new Float32Array(4*max),4);
  geometry.setAttribute('pigment',pigment);
  geometry.setAttribute('lighting',lighting);
  for(const attr of [mesh.instanceMatrix,pigment,lighting])attr.setUsage(T.DynamicDrawUsage);
  mesh.frustumCulled=false;
  mesh.count=0;
  mesh.receiveShadow=true;
  mesh.castShadow=false;
  scene.add(mesh);
  return {mesh, begin(x){
    mesh.count=0;
    probeX=x;
    faces=0;
  },add(matrix,c,lights){
    bounds.copy(geometry.boundingBox).applyMatrix4(matrix);
    faces|=probeFaces(bounds,-probeX,-probeHeight,0);
    const i=mesh.count++;
    mesh.setMatrixAt(i,matrix);
    pigment.setXYZW(i,c.paint.r,c.paint.g,c.paint.b,1);
    lighting.setXYZW(i,lights,c.brake,c.blink,c.heat);
  },finish(){
    // Main and wet-road cameras still see the full original batch.
    mesh.layers.mask=1|faces;
    mesh.visible=!!mesh.count;
    if(mesh.count>0)mesh.instanceMatrix.needsUpdate=pigment.needsUpdate=lighting.needsUpdate=true;
  }};
}
function contactShadow(scene){
  const geometry=new T.PlaneGeometry(1,1);geometry.rotateX(-P*.5);
  const n=64,bytes=new Uint8Array(n*n*4);
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const u=(x+.5)*2/n-1,v=(y+.5)*2/n-1;
    const dist=(Math.abs(u)**4+Math.abs(v)**4)**.25;
    const i=(y*n+x)*4;
    bytes[i]=bytes[i+1]=bytes[i+2]=255;
    bytes[i+3]=Math.round(221*smooth(clamp((1-dist)/.474,0,1)));
  }
  const map=new T.DataTexture(bytes,n,n,T.RGBAFormat);
  map.magFilter=map.minFilter=T.LinearFilter;
  map.needsUpdate=true;
  const mesh=new T.InstancedMesh(geometry,new T.MeshBasicMaterial({
    map,color:0x100f13,transparent:true,opacity:.9,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2
  }),limit);
  mesh.name='Traffic / contact';
  mesh.count=0;
  mesh.frustumCulled=false;
  scene.add(mesh);return mesh;
}
// A shared cookie drawn in one instanced pass for both axles. No per-car point
// lights or shadow atlas updates. Intensity is connected to brake pressure.
function spillLight(scene){
  const geometry=new T.PlaneGeometry(1,1);geometry.rotateX(-P*.5);
  const n=96,data=new Uint8Array(n*n*4);
  for(let i=0;i<n;i++)for(let j=0;j<n;j++){
    const t=i/(n-1),x=Math.abs(j*2/(n-1)-1),o=(i*n+j)*4;
    const spot=(x-.364-.12*t)/(.17+.46*t);
    const alpha=Math.exp(-spot*spot*1.35)*smooth(clamp(t/.163,0,1))*
      smooth(1-t)*smooth(clamp((1-x)/.17,0,1));
    data[o]=data[o+1]=data[o+2]=255;data[o+3]=Math.round(255*alpha);
  }
  const map=new T.DataTexture(data,n,n,T.RGBAFormat);
  map.magFilter=map.minFilter=T.LinearFilter;
  map.needsUpdate=true;
  const mesh=new T.InstancedMesh(geometry,new T.MeshBasicMaterial({
    map,transparent:true,blending:T.AdditiveBlending,depthWrite:false,
    polygonOffset:true,polygonOffsetFactor:-1
  }),limit*2);
  mesh.name='Traffic / lights';
  // Two narrow broken reflection lobes under each pair of rear lamps.
  // World distance, rather than vehicle UV, anchors highlights to the pavement.
  mesh.wetness={value:0}
  mesh.distanceMark={value:0}
  mesh.material.onBeforeCompile=shader=>{
    shader.uniforms.surfaceWet=mesh.wetness
    shader.uniforms.distanceMark=mesh.distanceMark
    shader.vertexShader='varying vec2 vRoadMark; uniform float distanceMark;\n'+shader.vertexShader
      .replace('#include <project_vertex>',`
        #include <project_vertex>
        vec3 pt=(instanceMatrix*vec4(transformed,1.)).xyz;
        vRoadMark=vec2(pt.x,distanceMark-pt.z);`)
    shader.fragmentShader='varying vec2 vRoadMark; uniform float surfaceWet;\n'+shader.fragmentShader
      .replace('#include <map_fragment>',`
        #include <map_fragment>
        if(vColor.r>vColor.b*3.&&surfaceWet>.01){
          float t=vMapUv.y;
          float stretch=1.-smoothstep(.12,1.,t);
          float grain=sin(13.7*vRoadMark.y+6.4*vRoadMark.x)+.55*sin(22.3*vRoadMark.x-33.1*vRoadMark.y);
          float variance=1.-smoothstep(.05,.32,fwidth(vRoadMark.y));
          float x=abs(vMapUv.x*2.-1.)-.353+.018*grain*variance;
          float width=.068+.06*t;
          float streak=exp(-x*x/(width*width))*smoothstep(.0,.096,t)*stretch;
          streak*=.73+.26*variance*grain;
          diffuseColor.a=mix(diffuseColor.a,streak+.10*diffuseColor.a,surfaceWet);
        }`)
  }
  mesh.frustumCulled=false;mesh.count=0;
  mesh.setColorAt(0,new T.Color(1,1,1));
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
  mesh.instanceColor.setUsage(T.DynamicDrawUsage);
  scene.add(mesh);
  return mesh;
}
// A single HUD-layer sprite. Keep the marker out of the wet road pass,
// environment probe and shadow maps, even over a long bend in the gallery.
function createMarker(scene,sim){
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=192;
  const ctx=canvas.getContext('2d');
  ctx.lineJoin='round';ctx.lineCap='round';
  ctx.beginPath();ctx.moveTo(39,71);ctx.lineTo(96,105);ctx.lineTo(153,71);
  ctx.lineWidth=31;ctx.strokeStyle='#101314';ctx.stroke();
  ctx.shadowColor='#ffffff';ctx.shadowBlur=20;ctx.lineWidth=17;
  ctx.strokeStyle='#ffffff';ctx.stroke();
  const map=new T.CanvasTexture(canvas);
  const material=new T.SpriteMaterial({map,depthWrite:false,depthTest:false,
    transparent:true,toneMapped:false,fog:false});
  const marker=new T.Sprite(material);
  marker.name='Intercept / lock';marker.layers.set(1);
  marker.renderOrder=400;marker.visible=false;
  scene.add(marker);
  return (p,road,alpha)=>{
    const target=sim.target,m=sim.mission;
    marker.visible=false;
    if(!sim.markers || !target?.active || !target.marked)return;
    const s=mix(target.lastS,target.s,alpha),x=mix(target.lastX,target.x,alpha);
    const gap=s-p.s;
    if(Math.abs(gap)>490 || Math.abs(gap)<1)return;
    const size=clamp((Math.abs(gap)+7)*.065,.67,30);
    marker.position.set(x+road(s)-road(p.s),1.69+size*(.33+.028*Math.sin(p.time*5)), -gap);
    marker.scale.setScalar(size);
    marker.material.color.setHex(m.hit>.5?0xffffff:m.lock?0x59ffd4:0xff9342);
    marker.material.opacity=smooth(clamp((490-Math.abs(gap))/65,0,1));
    marker.visible=true;
  };
}

function pursuitWing(){
  const s=new Shell();
  // Mounts enter the actual boot surface at y=.99 on the imported Altezza.
  for(const side of [-1,1]){
    s.box(.492*side,1.048,2.015,.038,.19,.11,3);
    s.box(.893*side,1.143,2.018,.023,.103,.265,3);
  }
  s.box(0,1.14,2.012,1.792,.044,.224,3);
  s.box(0,1.14,2.127,1.705,.019,.008,16);
  return s.geometry();
}
function view(scene,sim,loaded,classic){
  const {cars}=sim,marker=createMarker(scene,sim);
  const street=scene.userData.trafficReflection={value:null};
  const material=surface(null,street);
  const batches=[],shadow=contactShadow(scene),spill=spillLight(scene);
  const light=new T.Color();
  const add=(geometry,mat,count,name)=>{
    const b=batch(scene,geometry,mat,count,'Traffic / '+name);
    batches.push(b);return b;
  };
  const bodies=fleet.map(({name},i)=>{
    if(i===0)return [0,1].map(lod=>add(importedBody(loaded[lod],i,lod),material,limit,name+lod));
    const m=add(importedBody(loaded[i+1],i,false),surface(classic[i-1],street),limit,name);
    return [m,m];
  });
  const wing=add(pursuitWing(),material,3,'intercept wing');
  const wheels=[0,1].map(lod=>add(wheelGeometry(lod),material,limit*4,'wheels'+lod));
  const root=new T.Matrix4(),m=new T.Matrix4(),local=new T.Matrix4(),rot=new T.Matrix4();
  function render(p,road,lights=true,rear=false,alpha=1){
    marker(p,road,alpha);
    shadow.count=0;
    spill.count=0;
    const wet=(p.rain||0)*(1-.76*(p.cover||0));
    spill.wetness.value=wet;spill.distanceMark.value=p.s%4096;
    for(const b of batches)b.begin(p.x);
    const base=road(p.s);
    // Keep simulating the entire queue but skip instances behind the haze.
    const horizon=Math.min(frontRange,1.37/(scene.fog?.density || .002)+10);
    for(const c of cars)if(c.active){
      const smoothS=mix(c.lastS,c.s,alpha);
      const z=p.s-smoothS;
      if(z>(rear?rearRange:22) || z< -horizon)continue;
      const {l,w,wb,r}=c.spec;
      const x=mix(c.lastX,c.x,alpha)+road(smoothS)-base;
      const yaw=-Math.atan((road(c.s+1)-road(c.s-1))*.5)-c.angle+(c.dir<0?P:0);
      const dist=Math.abs(z);
      const lod=dist>(c.marked?78:c.type===0?42:62)?1:0;
      const tunnel=p.biome==='tunnel';
      const shade=tunnel?1:typeof lights==='boolean'?(lights?1:0):Number(lights)||0;
      c.blink=((p.time+c.phase)% .72)<.374?(c.secured?2:c.indicator):0;
      root.makeRotationY(yaw).setPosition(x,0,z);
      m.multiplyMatrices(root,local.makeRotationX(c.accel*.00188));
      bodies[c.type][lod].add(m,c,shade*(1+Math.max(tunnel?.55:0,wet)));
      if(c.marked||c.secured)wing.add(m,c,shade);
      m.multiplyMatrices(root,local.makeScale(w*1.483,1,l*1.232));
      m.elements[13]=.015;
      shadow.setMatrixAt(shadow.count++,m);
      if(dist<67){
        const near=smooth(clamp((67-dist)/18,0,1));
        if(shade>0){
          const f=(tunnel?.094:.024)*near*shade;
          local.makeScale(4.17,1,11.2).setPosition(0,.017,-l*.5-5.25);
          m.multiplyMatrices(root,local);
          spill.setMatrixAt(spill.count,m);
          spill.setColorAt(spill.count++,light.setRGB(f*.915,f*.947,f));
        }
        if(c.brake>.04 || tunnel || wet>.01){
          const f=((tunnel?.021:0)+c.brake*.091+wet*(.17+.33*c.brake))*near;
          const trail=2.81+wet*Math.min(10,dist*.39);
          local.makeScale(-3.7,1,-trail).setPosition(0,.019,l*.5+trail*.5-.13);
          m.multiplyMatrices(root,local);
          spill.setMatrixAt(spill.count,m);
          spill.setColorAt(spill.count++,light.setRGB(f,f*.03,f*.01));
        }
      }
      const steer=c.steer+c.dir*(road(c.s+2)+road(c.s-2)-2*road(c.s))*.25*wb;
      const shift=c.type===0?-.106:-.1635;
      for(const axle of [-1,1])for(const side of [-1,1]){
        const track=c.type===0?(axle<0?.774:.732):.704;
        local.makeRotationY((side<0?P:0)-(axle<0?steer:0));
        local.multiply(rot.makeRotationX(side*c.roll));
        local.multiply(rot.makeScale(r,r,r));
        local.setPosition(side*track,r,axle*wb*.5+shift);
        m.multiplyMatrices(root,local);
        wheels[lod].add(m,c,shade);
      }
    }
    shadow.visible=!!shadow.count;
    shadow.instanceMatrix.needsUpdate=true;
    spill.visible=!!spill.count;
    spill.instanceMatrix.needsUpdate=spill.instanceColor.needsUpdate=true;
    for(const b of batches)b.finish();
  }
  return render;
}
export async function createTraffic(scene){
  const sim=createTrafficSimulation();
  const base=new URL('../assets/traffic/',import.meta.url);
  const load=async path=>{
    const response=await fetch(new URL(path,base));
    if(!response.ok)throw Error(path+' '+response.status);
    return response.arrayBuffer();
  };
  const loader=new T.TextureLoader();
  const [loaded,classic]=await Promise.all([
    Promise.all(['altezza.bin','altezza-far.bin',...fleet.slice(1).map(spec=>spec.name+'.bin')].map(load)),
    Promise.all(fleet.slice(1).map(async spec=>{
      const texture=await loader.loadAsync(new URL(spec.texture,base).href);
      texture.colorSpace=T.SRGBColorSpace;
      texture.flipY=false;
      texture.anisotropy=4;
      return texture;
    }))
  ]);
  sim.markers=true;
  sim.render=view(scene,sim,loaded,classic);return sim;
}
