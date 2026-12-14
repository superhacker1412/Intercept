// Intercept contracts. All clocks advance in simulated seconds, including
// the transition after a lock. Pausing the drive freezes the contract too.
import {clamp} from './drive.js'

const contracts = [
  {name:'APEX',    duration:60, hold:3.25, pace:41, lane:1, paint:0xff5325, weave:6.8},
  {name:'VECTOR',  duration:55, hold:4.00, pace:49, lane:0, paint:0x23cee8, weave:4.1},
  {name:'ECLIPSE', duration:50, hold:4.75, pace:56, lane:1, paint:0xffbc0b, weave:3.2}
]

export function createPursuit(){
  const mission = {}
  let contract, peak, confirmed, streak, grace, nextMove, lastPasses

  function begin(stage) {
    contract=contracts[stage-1]
    Object.assign(mission,{
      status:'active',stage,name:contract.name,duration:contract.duration,
      time:contract.duration,progress:0,lock:false,hit:0,combo:0,next:0
    })
    peak=streak=grace=0
    nextMove=2.4
  }

  function reset(mode='chase'){
    confirmed=lastPasses=0
    Object.assign(mission,{mode,score:0,total:contracts.length,gap:0,x:0})
    begin(1)
    if(mode==='free'){
      mission.status='free'
      mission.name=''
      mission.time=mission.duration=mission.stage=0
    }
  }
  reset()

  // The calling simulation keeps the old car on the road, indicators active,
  // while the next target enters beyond the visible traffic corridor.
  function prepare(dt){
    mission.hit=Math.max(0,mission.hit-dt*2.8)
    if(mission.status!=='secured')return false
    mission.next=Math.max(0,mission.next-dt)
    if(mission.next>1e-7)return false
    if(mission.stage===mission.total){
      mission.status='won'
      return false
    }
    begin(mission.stage+1)
    return true
  }

  function pace(c,p){
    const gap=c.s-p.s
    // Ease after pulling too far ahead, then push over the crest of a pass.
    // Keep the same physical car even when the driver reverses or misses it.
    const far=clamp((gap-118)/210)
    const pressure=clamp((82-gap)/48)
    const boost=gap<0?14:pressure*(mission.stage-1)*3.4
    const escape=contract.pace+boost
    return escape+(24-escape)*far+2.1*Math.sin(p.time*.64+c.phase)
  }

  function evade(c,p,dt){
    nextMove-=dt
    if(nextMove>0 || c.lane!==c.to || c.s-p.s>105 || c.s-p.s<7)return 0
    nextMove=contract.weave
    // First driver is predictable. The other two break a sustained lock
    // whenever their adjacent lane is free.
    return mission.stage===1?(c.lane<2?1:-1):(c.x>p.x?1:-1)
  }

  function track(dt,p,c,x,s,impact){
    const m=mission
    if(!c.active || m.status!=='active')return
    m.gap=c.s-s
    m.x=c.x
    m.time=Math.max(0,m.time-dt)
    // No requirement to cause a collision. Staying in the slipstream of a
    // braking target is valid, even if the whole traffic queue slows down.
    m.lock=m.gap>=0 && m.gap<=33 && Math.abs(c.x-x)<=3.55 &&
      (p.speed>8 || (c.speed<10 && p.speed>=0 && m.gap<12))
    confirmed+=Math.max(0,p.passes-lastPasses)*25
    lastPasses=p.passes
    if(m.lock){
      grace=1.8
      streak+=dt
      m.combo=Math.min(4,1+Math.floor(streak))
      m.progress+=dt/contract.hold
    }else{
      streak=0
      m.combo=0
      grace=Math.max(0,grace-dt)
      if(!grace)m.progress-=dt*.032
    }
    if(impact>.064 && p.speed>5 && m.gap>=-1){
      const amount=clamp(impact)
      m.progress+=.125+.165*amount
      m.hit=1
      p.nitro=Math.min(1,p.nitro+.09+.07*amount)
    }
    m.progress=clamp(m.progress)
    if(m.progress>peak){
      confirmed+=(m.progress-peak)*(900+100*m.combo)
      peak=m.progress
    }
    if(m.progress>=1-1e-8){
      m.progress=1
      m.status='secured'
      m.next=2.6
      m.lock=false
      c.secured=true
      c.marked=false
      c.brake=1
      confirmed+=900+Math.ceil(m.time)*30
      p.nitro=Math.min(1,p.nitro+.4)
    }else if(m.time<1e-7){
      m.status='lost'
      m.time=0
      m.lock=false
    }
    m.score=Math.floor(confirmed)
  }

  return {mission,reset,prepare,pace,evade,track,get contract(){return contract}}
}

