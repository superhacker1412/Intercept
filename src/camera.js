import {clamp,follow,road,slope} from './drive.js'

function ease(value){
  const u=clamp(value)
  return u*u*(3-2*u)
}
const at=(last,next,alpha)=>next+((last??next)-next)*(1-alpha)

// The wave runs along the passing vehicle. Pressure at the nose, suction
// alongside, then a much weaker wake. No ambient oscillator or event timers.
function passingWave(p,cars,alpha){
  let wave=0
  for(const c of cars){
    if(!c.active||Math.abs(c.s-p.s)>16||c.impact>0)continue
    const relative=(c.speed??0)-p.speed
    if(relative<=4)continue
    const dx=at(c.lastX,c.x,alpha)-p.x,side=Math.abs(dx)
    if(side<1.65||side>5.25)continue
    const lateral=ease((side-1.65)/.55)*ease((5.25-side)/2.24)
    const energy=clamp((relative-4)/28)**2
    const d=at(c.lastS,c.s,alpha)-p.s
    const pulse=1-ease(Math.abs(d+.44*c.spec.l)/3.65)
    const suction=1-ease(Math.abs(d-.52*c.spec.l)/4.32)
    const trail=1-ease(Math.abs(d-7.8)/5.15)
    wave+=Math.sign(dx)*energy*lateral*(pulse-.67*suction+.19*trail)
  }
  return clamp(wave,-1,1)
}

const presets=[
  {distance:4.2,height:1.43,look:.8,breathe:.5,boost:10},
  {distance:5.8,height:1.85,look:.95,breathe:.6,boost:9},
  {distance:-.66,height:1.205,boost:16},
  {distance:9.5,height:2.7,look:1.10,breathe:1.2,boost:10}
]
const wrap=a=>Math.atan2(Math.sin(a),Math.cos(a))

// Use the interpolated simulation clock and travelled distance, so suspension
// motion stays continuous through shifts and does not depend on frame rate.
function roadMotion(cam,p,strength,speed,fast,hood){
  if(!strength||speed<=0)return
  const load=clamp(Math.abs(p.accel)/10+.45*Math.abs(p.lateralAcc)/10)
  const gain=strength*ease(speed/10)*(.72+.28*ease(speed/31))*
    (1-.48*fast)*(1+.22*load)*(hood?.76:1)
  const t=p.time,s=p.s
  const heave=.68*Math.sin(6*t+.09*s)+.32*Math.sin(11.4*t+.122*s+.8)
  const sway=.69*Math.sin(5.7*t+.081*s+.5)+.31*Math.sin(11.2*t+.128*s)
  const bounce=.76*heave+.24*Math.sin(15.4*t+.085*s+1.2)
  cam.position.y+=.013*gain*heave
  cam.rotateX(.0055*gain*bounce)
  cam.rotateY(.0031*gain*sway)
  cam.rotateZ(.0042*gain*(.68*sway+.32*Math.sin(8.1*t+.10*s)))
}

// The road shifts under the player. Track the camera and its target relative
// to the car, using the road tangent only once when reconstructing world yaw.
export function createCameraMount(cam){
  let slide=0,nitro=0,heading,arm,rise,lagX,lagZ,eyeX,eyeY,eyeZ,aimX,aimY,aimZ,lens
  let lastMode=-1,lastTime=0,lastS=0,clearance=0,wasHood=false
  cam.rotation.order='YXZ'
  const original=cam.quaternion.clone()
  function protect(p,cars,alpha,dt,reset){
    const y=cam.position.y
    // Keep the pivot in sight if the boom approaches a wall or another car.
    const eye=cam.position,off=road(p.s),center=road(p.s-eye.z)-off
    const safeX=center+clamp(eye.x-center,-8.31,8.31)
    const squeeze=Math.abs(eye.x-safeX)
    eye.x=safeX
    const dx=eye.x-p.x,dz=eye.z,span=dx*dx+dz*dz
    let lift=Math.min(3,squeeze*.84)
    for(const c of cars){
      if(!c.active||Math.abs(c.s-p.s)>13)continue
      const s=at(c.lastS,c.s,alpha)
      const rx=at(c.lastX,c.x,alpha)+road(s)-off-p.x,rz=p.s-s
      const t=clamp((rx*dx+rz*dz)/Math.max(.01,span))
      const clearance=Math.max(Math.abs(rx-t*dx)-.5*c.spec.w,Math.abs(rz-t*dz)-.5*c.spec.l)
      const buffer=.18+1.37*ease(p.speed/6)
      if(clearance>=buffer)continue
      const blend=clamp((buffer-clearance)/(buffer*.73))
      const required=.62+(c.spec.h+.39-.62)/Math.max(.46,t-.28)
      lift=Math.max(lift,Math.min(4.8-y,required-y)*blend*blend*(3-2*blend))
    }
    clearance=reset?lift:Math.max(lift,follow(clearance,0,4,dt))
    lift=clearance
    if(lift>.0001||squeeze>.001){
      eye.y+=lift
      const correction=clamp((lift+squeeze)*1.75)
      original.copy(cam.quaternion)
      cam.lookAt(p.x,.58,0)
      cam.quaternion.slerp(original,1-correction)
    }
  }

  function track(p,dt,settings,rear,orbit,cars,alpha,body){
    const mode=settings.cam,view=presets[mode],close=mode===0,hood=mode===2&&!rear
    const speed=Math.abs(p.speed),ratio=clamp(speed/55),fast=ease((speed-20)/50)
    const vertical=clamp((1.57-cam.aspect)/.76),poseDt=Math.min(dt,1/30)
    const tilt=p.orbitPitch||0,air=settings.shake*passingWave(p,cars,alpha)
    const reset=mode!==lastMode||hood!==wasHood||p.time<lastTime||Math.abs(lastS-p.s)>18||dt>.45
    // Retain boom inertia during a sudden stop, then lock the parked camera.
    const moving=Math.max(ease(speed/5),ease((p.shakePulse||0)/.085))
    const smooth=(value,target,hz,h=dt)=>reset||!moving?target:
      target+(follow(value,target,hz,h)-target)*moving
    // Follow the direction of travel through a slide so the player can
    // see the exit even at opposite lock.
    slide=smooth(slide,p.rearLoose||0,9)
    let target=body
    if(!hood&&speed>3){
      const forward=Math.sqrt(Math.max(0,speed*speed-p.vx*p.vx))
      const slip=wrap(Math.atan2(p.vx,forward)-p.yaw)
      if(Math.abs(slip)<=Math.PI*.6)target+=clamp(slip,-1.05,1.05)*Math.max(.55*(1-.7*fast),.93*slide)
    }
    if(rear)target+=Math.PI
    const rate=hood?26-12*fast:rear?30:4.5+2.5*ease((speed-5)/25)-3.8*fast
    heading=reset?target:target+smooth(wrap(heading-target),0,rate)
    // UltraDrive chase presets reach their full extension at 55 m/s.
    const baseFov=hood?73:62+10*vertical
    const jet=p.nitroActive?1:0
    nitro=reset?jet:follow(nitro,jet,jet>nitro?6:2.5,dt)
    const field=baseFov+view.boost*ratio*ratio+nitro*9
    lens=reset?field:follow(lens,field,2.5,dt)
    if(hood){
      cam.position.set(p.x+.66*Math.sin(heading),view.height,-.66*Math.cos(heading))
      cam.rotation.set(-.093-.5*tilt,-heading-orbit,0,'YXZ')
      clearance=0
    }else{
      const followView=mode===2?presets[1]:view
      const distance=followView.distance+(close?1.55*vertical:0)
      const height=followView.height+(close?.025*vertical:0)
      const side=ease(Math.abs(wrap(orbit))/.85)
      const neutralArm=distance+ratio*followView.breathe
      const neutralRise=height+.15*ratio
      const a=heading+orbit
      arm=smooth(arm,neutralArm,3)
      rise=smooth(rise,neutralRise,3)
      // Keep the diffuser in frame under full braking in the tighter Close view.
      const push=Math.max(close?-.14:-.78,clamp(p.accel*.55/9.81,-.6,.8)*moving)
      const backX=-Math.sin(a),backZ=Math.cos(a)
      lagX=smooth(lagX,backX*push,3.5)
      lagZ=smooth(lagZ,backZ*push,3.5)
      eyeX=smooth(eyeX,backX*arm+lagX,18,poseDt)
      eyeZ=smooth(eyeZ,backZ*arm+lagZ,18,poseDt)
      eyeY=smooth(eyeY,Math.max(.46,rise+tilt*arm*.8),10-5*fast,poseDt)
      const ahead=2.2+3*ratio
      aimX=smooth(aimX,Math.sin(heading)*ahead*(1-side),14)
      aimZ=smooth(aimZ,-Math.cos(heading)*ahead*(1-side),14)
      aimY=smooth(aimY,followView.look,8-4*fast,poseDt)
      // A 180° look-back sweeps an arc. Interpolating the two endpoints
      // alone would cut across the engine cover on the way to the front.
      const radius=Math.hypot(eyeX,eyeZ),minimum=arm-.66
      const scale=Math.max(1,minimum/Math.max(.001,radius))
      cam.position.set(p.x+eyeX*scale,eyeY,eyeZ*scale)
      cam.lookAt(p.x+aimX,aimY,aimZ)
      // Keep the Katana's low diffuser inside the close camera's
      // lower frustum when braking. Ease out as the driver orbits the car.
      if(close){
        const halfView=Math.atan(.9*Math.tan(lens*Math.PI/360))
        const floorAngle=Math.atan2(eyeY-.14,Math.hypot(eyeX,eyeZ)*scale-2.45)
        const pitch=Math.atan2(eyeY-aimY,Math.hypot(eyeX*scale-aimX,eyeZ*scale-aimZ))
        cam.rotateX(-Math.max(0,floorAngle-halfView-pitch)*(1-side))
      }
      protect(p,cars,alpha,poseDt,reset||!moving)
    }
    // Follow vertical travel even when a crash brings the car to a halt.
    cam.position.y+=p.lift||0
    if(hood){cam.rotateX(p.kickPitch||0);cam.rotateZ(p.kickRoll||0)}
    roadMotion(cam,p,settings.shake,speed,fast,hood)
    const impact=((p.shakePulse||0)*.06+nitro*.0035)*settings.shake
    if(impact>.0001){
      cam.rotateX((Math.sin(p.time*37.1)+Math.sin(p.time*23.7))*impact*.5)
      cam.rotateY((Math.sin(p.time*31.3)+Math.sin(p.time*17.9))*impact*.35)
      cam.rotateZ(Math.sin(p.time*29.3)*impact*.4)
    }
    cam.position.x-=.005*air
    cam.position.y+=.0011*Math.abs(air)
    if(air)cam.rotateZ(.00165*air)
    lastMode=mode;lastTime=p.time;lastS=p.s;wasHood=hood
    cam.fov=lens
  }
  return function mount(p,dt,settings,home,rear,orbit,cars,alpha=1){
    const body=Math.atan(slope(p.s))+p.yaw
    if(home){
      const mobile=cam.aspect<1.22,a=body-(mobile?.66:.68),z=mobile?Math.max(7.9,4.3/cam.aspect):6.4
      cam.position.set(p.x-z*Math.sin(a),mobile?1.48:1.11,z*Math.cos(a))
      cam.rotation.set(mobile?-.225:-.095,-a+(mobile?.028:.222),0,'YXZ')
      cam.fov=mobile?55:360/Math.PI*Math.atan(Math.tan(19*Math.PI/180)*Math.max(1,16/(9*cam.aspect)))
      lastMode=-1
    }else track(p,dt,settings,rear,orbit,cars,alpha,body)
    cam.updateProjectionMatrix()
    cam.updateMatrixWorld()
  }
}
