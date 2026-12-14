// Vertical contact response. Coordinates match KATANA, with the nose at -Z.
// Pitch and roll here are in radians, heave and spring travel in metres.
const mass=1280, pitchInertia=2000, rollInertia=520
const wheelLoad=mass*9.81/4
const axles=[
  {z:-1.29682,x:.84886,spring:50000,bump:2800,rebound:4900,bar:14000},
  {z: 1.27471,x:.86688,spring:54000,bump:3000,rebound:5200,bar:7600}
]
export function neutralSuspension(){
  return {lift:0,liftRate:0,kickPitch:0,pitchRate:0,kickRoll:0,rollRate:0,
    shakePulse:0,shockDelay:0}
}
export function strike(p,intensity,fore,side,wall=false){
  // Convert relative speed supplied by the road solver to a short impulse.
  // Small rubs must not lift an axle. Filter continuous bumper contact.
  if(p.shockDelay>0||intensity<.065)return
  const weight=Math.min(1,intensity)
  const energy=weight*weight
  p.shockDelay=.12
  p.shakePulse=Math.min(1.5,p.shakePulse+Math.min(1.2,1.2*weight)*(wall?.66:1))
  // Only a loaded suspension can deliver another launch. Repeated bumper
  // contact still shakes the camera but cannot ratchet the car into the air.
  const travel=p.lift+1.30*Math.abs(p.kickPitch)+.87*Math.abs(p.kickRoll)
  const load=Math.max(0,Math.min(1,(.09-travel)/.065))
  if(!load)return
  const impulse=mass*(.9*weight+5.5*energy)*load
  const pitch=fore*impulse*.44/pitchInertia
  const roll=side*impulse*.085/rollInertia
  const launch=load*energy*(Math.abs(fore)>.5?1.82:.83)
  p.liftRate=Math.min(2.1,p.liftRate+(wall?Math.min(.35,launch):launch))
  p.pitchRate=Math.max(-1.81,Math.min(1.81,p.pitchRate+pitch*(wall?.55:1)))
  p.rollRate=Math.max(-1.34,Math.min(1.34,p.rollRate+roll*(wall?.55:1)))
}

function spring(z,dz,a){
  if(z>=.09)return 0
  const stop=380000*Math.max(0,-z-.045)
  return Math.max(0,wheelLoad-a.spring*z-dz*(dz<0?a.bump:a.rebound)+stop)
}

export function settle(p,h){
  p.shockDelay=Math.max(0,p.shockDelay-h)
  p.shakePulse*=Math.exp(-5*h)
  if(p.shakePulse<.0001)p.shakePulse=0
  if(!p.lift&&!p.liftRate&&!p.kickPitch&&!p.pitchRate&&!p.kickRoll&&!p.rollRate)return
  let fy=-mass*9.81,tx=0,tz=0
  for(const axle of axles){
    const y=p.lift-axle.z*p.kickPitch,vy=p.liftRate-axle.z*p.pitchRate
    const dy=axle.x*p.kickRoll,dv=axle.x*p.rollRate
    const left=spring(y-dy,vy-dv,axle),right=spring(y+dy,vy+dv,axle)
    fy+=left+right
    tx-=(left+right-2*wheelLoad)*axle.z
    tz+=(right-left-(left&&right?4*axle.bar*dy:0))*axle.x
  }
  p.liftRate+=fy*h/mass
  p.pitchRate+=tx*h/pitchInertia
  p.rollRate+=tz*h/rollInertia
  p.lift+=p.liftRate*h
  p.kickPitch+=p.pitchRate*h
  p.kickRoll+=p.rollRate*h
  // Contact at the low splitter or diffuser. Project its downward velocity
  // out along the surface normal, leaving the opposite axle free to rise.
  const z=p.kickPitch>0?2.22:p.kickPitch<0?-2.26:0,x=-.88*Math.sign(p.kickRoll)
  const gap=.022+p.lift-z*p.kickPitch+x*p.kickRoll
  if(gap<0){
    p.lift-=gap
    const inward=Math.min(0,p.liftRate-z*p.pitchRate+x*p.rollRate)
    const normal=-inward/(1/mass+z*z/pitchInertia+x*x/rollInertia)
    p.liftRate+=normal/mass
    p.pitchRate-=normal*z/pitchInertia
    p.rollRate+=normal*x/rollInertia
  }
  if(Math.abs(p.lift)+Math.abs(p.kickPitch)+Math.abs(p.kickRoll)<.00015 &&
     Math.abs(p.liftRate)+Math.abs(p.pitchRate)+Math.abs(p.rollRate)<.002){
    p.lift=p.liftRate=p.kickPitch=p.pitchRate=p.kickRoll=p.rollRate=0
  }
}
