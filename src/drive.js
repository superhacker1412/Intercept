import {neutralSuspension,strike,settle} from './suspension.js'

// SI units. s measures forward progress in the road frame, +x is right.
export const STEP = 1/120
export const clamp = (v, lo=0, hi=1) => Math.max(lo,Math.min(hi,v))
export const follow = (value,target,hz,dt) => value+(target-value)*(-Math.expm1(-hz*dt))
export const LOOP=6144
const k=2*Math.PI/LOOP
export const road=s=>29*Math.sin(3*k*s-.3)+26*Math.sin(6*k*s+.6)+9*Math.sin(10*k*s-.4)+4.25*Math.sin(17*k*s-1.28)
export const slope=s=>k*(87*Math.cos(3*k*s-.3)+156*Math.cos(6*k*s+.6)+90*Math.cos(10*k*s-.4)+72.25*Math.cos(17*k*s-1.28))
export const curve=s=>-k*k*(261*Math.sin(3*k*s-.3)+936*Math.sin(6*k*s+.6)+900*Math.sin(10*k*s-.4)+1228.25*Math.sin(17*k*s-1.28))
export const playerLimit = yaw => 7.59-1.89*Math.abs(Math.sin(yaw))
export const districts=[
  ['pass','Hakone'],['tunnel','Mizumi'],['shore','Ashi'],['pass','Akane'],['shore','Shiro'],
  ['pass','Kasumi'],['tunnel','Futago'],['shore','Aoba'],['pass','Kiri']
]
const lengths=[2,8,10,18,13,27,7,21,22]
const length=LOOP/48
export function galleryAt(s){
  const z=(s%LOOP+LOOP)%LOOP
  return clamp((Math.max(Math.min(z-104,480-z),Math.min(z-3760,4072-z))+3)/6)
}
export function zone(n){
  let i=0, local=((n%length)+length)%length
  while(local>=lengths[i]) local-=lengths[i++]
  return {id:i,kind:districts[i][0],name:districts[i][1],index:local,left:lengths[i]-local,span:lengths[i]}
}
export function player(){
  return {...neutralSuspension(),s:0,x:-1.85,laneAssist:true,reverseHold:0,indicator:0,vx:0,speed:0,rpm:950,gear:1,shift:0,steer:0,steerInput:0,time:0,
    accel:0,lateralAcc:0,slip:0,brake:0,throttle:0,heat:0,impact:0,joint:0,
    biome:'pass',aeroHold:false,district:0,lights:true,yaw:0,yawV:0,hand:0,clean:0,passes:0,
    nitro:1,nitroActive:false,boost:0,rearLoose:0,driftAngle:0,drift:0,driftDistance:0,
    streak:0,cooldown:0,hits:0,peak:0,abs:0,record:0,shoulder:0}
}
// Seven forward gears for the V12.
const gearLimit=[0,86,125,166,207,251,301,367] // at 9250 rpm
const tractiveScale=[0,1100,1180,1240,1310,1530,1610,1360]
function impact(p,force){
  if(p.cooldown<=0){
    p.cooldown=.48;p.hits++;p.streak=0;p.clean=0
    p.impact=clamp(force,.18,1)
    p.yawV+=-Math.sign(p.vx)*p.impact*.6
  }
}
const wheelbase=2.693, gravity=9.81, degree=Math.PI/180, lock=34*degree
// The simulation follows a curved road frame. The rack also follows its
// tangent and progressively countersteers once the rear axle breaks loose.
export function rackAngle(p){
  if(p.laneAssist===false||p.speed<=2)return p.steer
  const along=Math.sqrt(Math.max(0,p.speed*p.speed-p.vx*p.vx))
  const lateral=p.vx*Math.cos(p.yaw)-along*Math.sin(p.yaw)
  const forward=Math.max(.5,along*Math.cos(p.yaw)+p.vx*Math.sin(p.yaw))
  const rearSlip=Math.atan2(lateral-p.yawV*1.465,forward)
  const frontSlip=Math.atan2(lateral+p.yawV*(wheelbase-1.465),forward)
  const correction=.8*frontSlip*clamp((Math.abs(rearSlip)-.06)/.18)
  const roadAngle=Math.atan(wheelbase*curve(p.s)/(1+slope(p.s)**2)**1.5)
  return clamp(p.steer+(roadAngle+correction)*clamp((p.speed-2)/4),-lock,lock)
}
const topSpeed=112
function pathAngle(p){
  const speed=p.laneAssist===false&&p.speed<0?Math.min(-.1,p.speed):Math.max(.1,p.speed)
  return Math.asin(clamp(p.vx/speed,-1,1))
}

// The rear brakes release much faster than a sliding rear tyre regains grip.
// Throttle keeps the slide alive, countersteer and foot braking catch it.
function rearGrip(p,u,h){
  const angle=p.yaw-pathAngle(p)
  const entry=clamp((p.speed-4)/6)*clamp(2.2*Math.abs(u)+.29*Math.abs(p.vx)+4*Math.abs(angle))
  const catchRate=clamp(-u*angle*4)
  const sustain=p.throttle*clamp((Math.abs(angle)-.055)/.29)
  const target=p.cooldown>0?0:entry*p.hand
  const rate=target>p.rearLoose?19:3.35-2.55*sustain+3.1*catchRate+4*p.brake
  p.rearLoose=follow(p.rearLoose,target,rate,h)
  if(p.rearLoose<.0001)p.rearLoose=0
  return p.rearLoose
}

function yawSlide(p,u,h,normalMoment){
  const angle=p.yaw-pathAngle(p)
  // Steering torque at the front axle can rotate the body while momentum
  // still carries it down the lane. Progressive self-alignment limits spins.
  const loose=p.rearLoose
  const maxSlip=.85-.35*clamp((p.speed-26)/52)
  const driveTorque=16*u*maxSlip+2.8*p.throttle*clamp(4*angle,-1,1)
  const align=8.5*angle+7.5*angle*(angle/maxSlip)**2
  const moment=driveTorque-align-5.6*p.yawV
  const mix=loose*(2-loose)
  p.yawV+=h*(normalMoment*(1-mix)+moment*mix)
  p.yaw+=h*p.yawV
}

function updateDrift(p,metres,clean){
  p.driftAngle=p.yaw-pathAngle(p)
  const slip=Math.abs(p.driftAngle)
  const sliding=clean&&p.rearLoose>.065&&slip>.10&&p.speed>=8.33
  p.drift=sliding?clamp((slip-.075)/.44):0
  p.driftDistance=sliding?p.driftDistance+metres:0
  if(!clean){p.rearLoose=0;p.boost=0;p.nitroActive=false}
}

function nitroDrive(p,keys,h){
  const boostSlide=p.drift>.12&&p.speed>9&&p.rearLoose>.33
  const open=keys.nitro>.5&&keys.throttle>.15&&p.speed>1&&p.nitro>0&&
    p.cooldown<=0&&p.shoulder===0&&keys.brake<.05&&(boostSlide||(keys.hand<.05&&p.hand<.18))&&p.brake<.1&&p.speed<topSpeed-.05
  p.nitroActive=open
  p.boost=follow(p.boost,open?1:0,open?10:7,h)
  if(p.boost<.001)p.boost=0
  if(!open)return 0
  const burn=Math.min(h/5,p.nitro)
  p.nitro=p.nitro-burn<1e-10?0:p.nitro-burn
  return (9.6+3.5*p.drift)*p.boost*(burn*5/h)*clamp((topSpeed-p.speed)/6)
}

// In manual mode the road only defines our coordinates. Integrate wheel travel
// in world space, then subtract the change in road position and bearing. This
// keeps a centred rack on a straight course, even on a bend or in reverse.
function manualDrive(p,oldV,tyre,h){
  const v=p.speed, speed=Math.abs(v)
  if(!speed){
    p.vx=p.yawV=p.lateralAcc=p.slip=p.rearLoose=0
    return
  }
  const path=Math.abs(oldV)>.01?Math.asin(clamp(p.vx/oldV,-.7,.7)):p.yaw
  const loose=v<0?0:rearGrip(p,p.steerInput,h)
  const grip=tyre*(1-.66*p.hand)*Math.sqrt(1-.75*clamp((v-oldV)/h/tyre,-1,1)**2)
  const request=v*v*Math.tan(p.steer)/wheelbase*(1-.38*loose)
  const lat=clamp(request,-grip,grip)
  const turn=lat/v*h
  const tangent=Math.atan(slope(p.s)),bearing=tangent+path+.5*turn
  const start=p.s
  p.s+=v*Math.cos(bearing)*h
  p.x+=v*Math.sin(bearing)*h-(road(p.s)-road(start))
  const bend=Math.atan(slope(p.s))-tangent
  const heading=clamp(path+turn-bend,-.76,.76)
  p.vx=v*Math.sin(heading)
  p.lateralAcc=follow(p.lateralAcc,lat,13,h)
  p.slip=follow(p.slip,clamp(Math.abs(request-lat)/7+.9*p.hand+.16*p.abs)*clamp(speed/10),8,h)
  p.yaw+=heading-path
  if(v<0){
    p.yaw=heading;p.yawV=p.rearLoose=0
  }else{
    yawSlide(p,p.steerInput,h,110*(heading-p.yaw)-17*p.yawV)
  }
}

function steer(p,keys,oldV,tyre,h){
  // Digital input builds more slowly at speed. On reversal the spring return
  // adds to the driver's rate only until the rack passes through centre.
  const v=p.speed,command=clamp(keys.steer,-1,1),speedBlend=clamp(oldV/38)
  const press=4.6-1.8*speedBlend,release=6.5-1.5*speedBlend
  const rate=keys.analog?9:command===0?release:command*p.steerInput<0?press+release:press
  const delta=command-p.steerInput
  const u=p.steerInput=Math.abs(delta)<=rate*h?command:p.steerInput+Math.sign(delta)*rate*h
  const allowance=(5.5-4.7*clamp((v-20)/25))*degree
  const cap=Math.min(lock,.9*gravity*wheelbase/Math.max(v*v,1)+allowance)
  if(p.laneAssist===false){
    // Keep most of the wheel's travel usable even at motorway speeds.
    p.steer=u*Math.min(lock,Math.atan(1.16*tyre*wheelbase/Math.max(1,v*v)))
    return manualDrive(p,oldV,tyre,h)
  }
  p.steer=cap*u
  if(!v){
    p.vx=p.yaw=p.yawV=p.lateralAcc=p.slip=p.rearLoose=0
    return
  }

  const loose=rearGrip(p,u,h)
  const assist=clamp((v-8)/12)*(1-p.hand)*(1-loose)**2
  const targetRate=u*Math.min(v*Math.tan(lock)/wheelbase,2.3*gravity/v)
  const yawAccel=assist*clamp(7*(targetRate-p.yawV),-6,6)
  const speedAlong=Math.sqrt(Math.max(0,v*v-p.vx*p.vx))
  const sideSpeed=p.vx*Math.cos(p.yaw)-speedAlong*Math.sin(p.yaw)
  const sideCorrection=assist*clamp(-4.5*sideSpeed,-1.3*gravity,1.3*gravity)

  // Only the tyre force turns the car. The slip allowance in the rack cap
  // lets the wheels turn farther without saturating a small steering input.
  const grip=tyre*(1-.66*p.hand)*Math.sqrt(1-.75*clamp((v-oldV)/h/tyre,-1,1)**2)
  const bend=clamp(v*v*curve(p.s),-grip,grip)
  const demand=u*Math.min(v*v*Math.tan(cap)/wheelbase,1.36*gravity)
  const damping=(1.58+4.35*(1-Math.abs(u))**3)*(1-.77*p.hand)
  const request=demand*(1-.38*loose)+sideCorrection-damping*p.vx
  const lat=clamp(bend+request,-grip,grip)
  const limit=Math.min(v*.54,8.2)
  p.vx=clamp(p.vx+h*(lat-bend),-limit,limit)
  p.lateralAcc=follow(p.lateralAcc,lat,13,h)
  p.slip=follow(p.slip,clamp(Math.abs(bend+request-lat)/7+.9*p.hand+.16*p.abs)*clamp(v/10),8,h)

  // The camera and body yaw are relative to the road tangent. Align the body
  // with its path between inputs without pulling the car to a lane centre.
  const heading=Math.atan2(p.vx,Math.max(v,7))
  const yawGoal=heading*.87+.11*(p.slip>.16?rackAngle(p):p.steer)*clamp(v/6)
  yawSlide(p,u,h,110*(yawGoal-p.yaw)-17*p.yawV+yawAccel)
  p.x+=p.vx*h
  p.s+=Math.sqrt(Math.max(0,v*v-p.vx*p.vx))*h
}
export function step(p,keys,traffic,density,h=STEP){
  const oldS=p.s, oldV=p.speed, passes=p.passes
  p.time+=h;p.cooldown-=h;p.impact*=Math.exp(-7*h);p.joint*=Math.exp(-21*h)
  p.hand=follow(p.hand,keys.hand,11,h)
  if(p.gear>0 && p.speed<=.001 && keys.brake>.4 && !keys.throttle && keys.hand<.1){
    p.reverseHold+=h
    if(p.reverseHold>=.3){p.gear=-1;p.shift=0;p.reverseHold=0}
  }else p.reverseHold=0
  if(p.gear<0 && p.speed>=-.001 && keys.throttle>.1){p.speed=0;p.gear=1;p.brake=p.throttle=0}
  if(p.gear<0){
    p.brake=follow(p.brake,keys.throttle,20,h)
    p.throttle=follow(p.throttle,keys.brake*(1-clamp(p.hand+p.brake)),12,h)
    p.speed=clamp(oldV+(1.3+12*p.brake+9*p.hand-7*p.throttle)*h,-14,0)
    p.accel=follow(p.accel,(p.speed-oldV)/h,15,h)
    p.rpm=follow(p.rpm,950-410*p.speed+500*p.throttle,16,h)
    p.steerInput=follow(p.steerInput,keys.steer,10,h)
    p.steer=p.steerInput*lock
    p.boost=p.abs=0;p.nitroActive=false
    if(p.laneAssist===false)manualDrive(p,oldV,11.4,h)
    else{
      p.yaw=follow(p.yaw,-.32*p.steerInput*clamp(-p.speed/3),6,h)
      p.yawV=p.rearLoose=p.slip=p.lateralAcc=0
      p.vx=p.speed*Math.sin(p.yaw)
      p.x+=p.vx*h
      p.s+=p.speed*Math.cos(p.yaw)*h
    }
  }else{
    p.brake=follow(p.brake,keys.brake,keys.brake>0?19:13,h)
    const handCut=p.hand*(1.4-.97*p.rearLoose)
    p.throttle=follow(p.throttle,keys.throttle*(1-clamp(p.brake*1.4+handCut)),14,h)
    const kmh=oldV*3.6
    p.shift=Math.max(0,p.shift-h)
    const revs=kmh/gearLimit[p.gear]
    if(!p.shift){
      if(p.gear<7 && revs>.73+.242*p.throttle && p.throttle>.08){
        p.gear++;p.shift=.103
      }else if(p.gear>1 && kmh/gearLimit[p.gear-1]<.59+p.throttle*.285+p.brake*.13){
        p.gear--;p.shift=.128
      }
    }
    p.rpm=follow(p.rpm,clamp(Math.max(940+2250*p.throttle,kmh*9250/gearLimit[p.gear]),940,9350),p.shift?20:32,h)
    const band=p.rpm/9250
    const torque=.73+.32*Math.sin(Math.PI*clamp((band-.22)*1.03))
    const drive=torque*tractiveScale[p.gear]/gearLimit[p.gear]*p.throttle*(p.shift>.045?.13:1)*(p.rpm>9270?.05:1)
    const drag=.145+.000345*oldV*oldV+.8*band*(1-p.throttle)
    const rain=(p.rain||0)*(p.biome==='tunnel'?.25:1)
    const tyre=(11.4+.00049*oldV*oldV)*(1-.18*rain)
    const brakeForce=tyre*clamp(p.brake*1.075+p.hand*.55)
    const extra=nitroDrive(p,keys,h)
    const scrub=Math.min(3.8,p.rearLoose*Math.abs(p.driftAngle)*5.8)
    const traction=Math.min(tyre+extra*.46,drive+extra)
    const newV=clamp(oldV+(traction-drag-brakeForce-scrub)*h,0,topSpeed)
    p.accel=follow(p.accel,(newV-oldV)/h,17,h)
    p.speed=newV
    p.abs=clamp((p.brake-.89)*10)*clamp((p.speed-5)/6)
    // Brake energy proportional to work. Forced convection rises with air speed.
    p.heat=clamp(p.heat+h*(oldV*brakeForce*.00053-p.heat*(.039+oldV*.00072)))
    steer(p,keys,oldV,tyre,h)
    p.peak=Math.max(p.peak,newV)
  }
  if(Math.floor(oldS/48)!==Math.floor(p.s/48)){
    const z=zone(Math.floor(p.s/48))
    p.biome=z.kind;p.district=z.id
    p.joint=z.kind==='bridge'||z.kind==='tunnel'?1:.12
  }
  let touching=false
  if(traffic){
    const collision=traffic.step(h,p,density)
    if(collision){
      // Continuing bumper contact breaks the clean run even when the impact
      // sound, jolt and hit counter are on cooldown.
      touching=true
      p.clean=0;p.streak=0
      p.speed=clamp(collision.speed,-14,topSpeed)
      if(p.speed>0&&p.gear<0)p.gear=1
      if(p.speed<0)p.gear=-1
      p.vx=clamp(collision.vx,-8,8)
      p.x=collision.x??p.x
      p.s=collision.s??p.s
      if(collision.intensity>0){
        strike(p,collision.intensity,collision.fore??-1,collision.side??0)
        impact(p,collision.intensity)
      }
    }
    for(const c of traffic.cars){
      if(c.active===false) continue
      const gap=c.s-p.s
      if(c.impact>0){c._ahead=false;continue}
      if(gap>6)c._ahead=true
      if(c._ahead && gap< -4.9){
        if(!touching && gap> -6 && p.cooldown<=0 && p.speed>c.speed+1 && Math.abs(p.x)<=6.9){
          p.passes++;p.streak++
        }
        c._ahead=false
      }
    }
  }
  const bound=playerLimit(p.yaw)
  if(Math.abs(p.x)>bound){
    const sign=Math.sign(p.x)
    p.x=sign*bound
    if(sign*p.vx>0){
      const severity=clamp(Math.abs(p.vx)/7+oldV/220)
      if(p.cooldown<=0)p.speed=Math.max(0,p.speed*(1-.15*severity)-Math.abs(p.vx)*.7)
      strike(p,clamp(Math.abs(p.vx)/7),0,-sign,true)
      impact(p,severity)
      p.vx=-sign*Math.min(4,Math.abs(p.vx)*.52+.65)
      p.yawV=-sign*.22
    }
  }
  // The outer tyres cross the solid line at 7.7 m. Brief corrections are OK.
  p.shoulder=Math.abs(p.x)>6.9?p.shoulder+h:0
  if(p.shoulder>=.5){p.clean=0;p.streak=0}
  const clean=!touching&&p.cooldown<=0&&p.shoulder===0
  const metres=Math.max(0,p.s-oldS)
  updateDrift(p,metres,clean)
  if(clean){
    p.clean+=metres
    if(!(keys.nitro>.5)&&p.boost<.1){
      const cruise=.016*clamp((p.speed-17)/18)
      const recovery=p.drift>0?.065+.145*p.drift:cruise
      p.nitro=Math.min(1,p.nitro+recovery*h+.105*(p.passes-passes))
    }
  }
  settle(p,h)
  p.record=Math.max(p.record,p.clean)
  return p
}
