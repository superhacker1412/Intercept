import * as T from 'three'
import {road,slope,LOOP,galleryAt,follow} from './drive.js'
import {createRidge} from './ridge.js'
import {materials} from './materials.js'
import {probeFaces,probeHeight} from './probe.js'

const S=48, PI=Math.PI
const tone=(a,f)=>[a[0]*f,a[1]*f,a[2]*f]
const plain=[0,0,1,1]
class Batch {
  constructor(center){
    this.org=road(center)
    this.s=center
    this.P=[];this.C=[];this.U=[];this.K=[];this.I=[]
  }
  point(x,y,l){return [x+road(l)-this.org,y,this.s-l]}
  q(a,b,c,d,color,mode=0,uv=plain,top=null){
    const i=this.K.length
    this.P.push(a[0],a[1],a[2],b[0],b[1],b[2],c[0],c[1],c[2],d[0],d[1],d[2])
    this.I.push(i,i+1,i+2,i+2,i+3,i)
    this.K.push(mode,mode,mode,mode)
    this.U.push(uv[0],uv[1],uv[2],uv[1],uv[2],uv[3],uv[0],uv[3])
    const t=top||color
    this.C.push(color[0],color[1],color[2],color[0],color[1],color[2],t[0],t[1],t[2],t[0],t[1],t[2])
  }
  surface(target,mat){
    if(this.K.length===0)return
    const g=new T.BufferGeometry()
    for(const [n,k,size] of [['position','P',3],['tint','C',3],['uv','U',2],['kind','K',1]])g.setAttribute(n,new T.Float32BufferAttribute(this[k],size))
    g.setIndex(this.I)
    g.computeBoundingBox();g.computeBoundingSphere()
    const mesh=new T.Mesh(g,mat)
    target.add(mesh)
  }
}

// A ribbon follows the same road frame as the tyres at all segment seams.
function ribbon(batch,u,v,h,k,start,end,tint,mode=0,last=null){
  batch.q(batch.point(u,h,start),batch.point(v,k,start),batch.point(v,k,end),batch.point(u,h,end),
    tint,mode,[u,start,v,end],last)
}

const cement=[.57,.56,.51],white=[.82,.82,.78],iron=[.24,.24,.23],steel=[.46,.49,.49]
function face(b,x,h,k,s,t,c,m=0,top=null){
  b.q(b.point(x,h,s),b.point(x,h,t),b.point(x,k,t),b.point(x,k,s),c,m,[s,h,t,k],top)
}
function cross(b,u,v,h,k,s,c,m=0){
  b.q(b.point(u,h,s),b.point(v,h,s),b.point(v,k,s),b.point(u,k,s),c,m,[u,h,v,k])
}
function box(b,u,v,h,k,s,t,c,m=0){
  face(b,u,h,k,s,t,c,m)
  face(b,v,h,k,s,t,tone(c,.72),m)
  cross(b,u,v,h,k,s,tone(c,.78),m)
  cross(b,u,v,h,k,t,tone(c,.67),m)
  ribbon(b,u,v,k,k,s,t,tone(c,1.24),m)
  if(h>.3)ribbon(b,u,v,h,h,s,t,tone(c,.48),m)
}
function wire(b,x,y,s,X,Y,t,r,c){
  const a=b.point(x,y,s),d=b.point(X,Y,t)
  const offset=(p,k)=>[p[0]+(k===0?r:0),p[1]+(k===1?r:0),p[2]+(k===2?r:0)]
  b.q(a,d,offset(d,0),offset(a,0),c)
  b.q(a,d,offset(d,1),offset(a,1),c)
  if(t===s)b.q(a,d,offset(d,2),offset(a,2),c)
}
function power(b,s){
  const x=8.74,y=10.5
  box(b,x-.118,x+.118,.04,y,s-.12,s+.12,steel,4)
  for(const h of [7.32,9.78])box(b,x-1.44,x+1.4,h,h+.125,s-.084,s+.084,iron)
  for(const [xx,h] of [[-1.3,10.16],[-.58,10.16],[.26,10.16],[1.23,10.16],[-1,7.57],[.75,7.57]]){
    box(b,x+xx-.08,x+xx+.08,h-.34,h,s-.08,s+.08,steel)
    const a=x+xx
    const sag=j=>h-3.8*j*(1-j)
    const off=j=>a+road(s)*(1-j)+road(s+S)*j-road(s+j*S)
    for(let j=0;j<1;j+=.125)
      wire(b,off(j),sag(j),s+j*S,off(j+.125),sag(j+.125),s+(j+.125)*S,.037,iron)
  }
}
function lamp(b,s){
  box(b,-8.87,-8.71,0,6.82,s-.085,s+.085,steel)
  wire(b,-8.85,6.75,s,-8.35,7.44,s,.13,steel)
  wire(b,-8.36,7.44,s,-6.74,7.83,s,.13,steel)
  box(b,-6.94,-6.03,7.68,7.88,s-.18,s+.18,iron)
  ribbon(b,-6.86,-6.12,7.67,7.67,s-.138,s+.138,white,9)
}
function gallery(b,s,t){
  // The wall and overhead slab meet at a reinforced haunch.
  face(b,9.15,.13,5.24,s,t,[.45,.45,.44],14)
  ribbon(b,9.15,8.06,5.24,6.36,s,t,[.36,.352,.34],4)
  ribbon(b,-9.47,8.06,6.36,6.36,s,t,[.295,.289,.278],4)
  ribbon(b,-9.47,10.16,7.41,7.41,s,t,cement,4)
  face(b,-9.47,6.36,7.41,s,t,cement,4)
  box(b,-9.42,-8.72,.13,6.36,s,s+.68,cement,4)
  box(b,-9.36,-8.43,5.83,6.34,s,s+.68,tone(cement,.72),4)
  box(b,-9.36,-8.54,.08,.54,s,s+.68,tone(cement,.8),4)
  for(let i=0;i<3;i++)face(b,-8.88,1.01+.24*i,1.06+.24*i,s+.68,t,iron)
  box(b,-8.93,-8.81,.24,1.54,s+4,s+4.1,steel)
  box(b,7.25,7.3,6.21,6.36,s,t,iron)
  box(b,7.55,7.6,6.21,6.36,s,t,iron)
  if(s%16===0){
    box(b,8.89,9.15,4.35,4.67,s+1,s+3,iron)
    face(b,8.87,4.39,4.64,s+1.04,s+2.96,[1.45,1.38,1.16],9)
    cross(b,8.91,9.13,4.37,4.65,s+.99,white,9)
  }
  if(s===104||s===3760||t===480||t===4072){
    const l=s===104||s===3760?s:t
    cross(b,-9.47,10.16,6.36,7.41,l,cement,4)
    cross(b,8.07,10.16,5.28,6.36,l,cement,4)
    cross(b,9.15,10.16,0,5.29,l,cement,4)
    box(b,-9.63,-8.64,0,6.37,l-.45,l+.01,cement,4)
    box(b,-9.74,10.3,7.37,7.58,l-.65,l+.64,steel,4)
    for(const i of [-8.62,8.97])box(b,i-.135,i+.135,.75,2.56,l-.53,l+.51,white,16)
  }
}
function openAir(b,s,t){
  face(b,9.19,.15,3.03,s,t,[.54,.54,.462],12)
  box(b,9.06,9.45,3.03,3.19,s,t,cement,4)
  face(b,9.2,3.19,4.52,s,t,iron,13)
  for(let j=s;j<t;j+=4)box(b,9.11,9.23,3.16,4.59,j,j+.12,iron)
  face(b,9.11,4.5,4.59,s,t,steel)
  // Pressed corrugated guardrail with bright trailing edge.
  for(let i=0;i<2;i++){
    const y=.51+.168*i
    ribbon(b,-8.66,-8.52,y,y+.079,s,t,tone(steel,.64))
    ribbon(b,-8.52,-8.66,y+.079,y+.168,s,t,white)
  }
  for(let j=s;j<t;j+=4)box(b,-8.87,-8.69,.15,.92,j,j+.16,steel)
  if(s%16===0){
    box(b,-8.79,-8.69,.9,1.2,s,s+.14,white)
    cross(b,-8.815,-8.66,1.073,1.2,s-.01,[.97,.55,.13],9)
  }
  if((s>=480&&s<640||s>=4072&&s<4240||s>=2260&&s<2460)&&s%16===0){
    box(b,-8.79,-8.69,.93,2.08,s+1,s+1.11,iron)
    cross(b,-9.25,-8.31,1.74,2.48,s+.96,[1,.64,.16],15)
  }
}
function segment(index,material){
  const start=index*S,g=new T.Group(),b=new Batch(start+24)
  for(let s=start;s<start+S;s+=8){
    const t=s+8
    for(let j=s;j<t;j+=2)ribbon(b,-9.19,9.19,0,0,j,j+2,[1,0,1],1)
    for(const side of [-1,1]){
      face(b,side*8.42,0,.154,s,t,steel,4)
      ribbon(b,side*8.42,side*9.3,.154,.154,s,t,cement,4)
    }
    face(b,-9.3,-7,.154,s,t,cement,4)
    ribbon(b,-302,-9.3,-6,-6,s,t,[.224,.316,.336],11)
    if(galleryAt(s+4))gallery(b,s,t)
    else openAir(b,s,t)
  }
  if(!galleryAt(start+12))lamp(b,start+12)
  if(!galleryAt(start+4)&&!galleryAt(start+52)&&!galleryAt(start+28))power(b,start+4)
  b.surface(g,material)
  return g
}
export async function createWorld(scene){
  const mat=await materials(scene),u=mat.uniforms
  const ridge=await createRidge(scene,u)
  const pool=Array.from({length:LOOP/S},(_,i)=>segment(i,mat.main))
  scene.add(...pool)
  scene.fog=new T.FogExp2(0x688793,.0056)
  let light=1
  function resetLight(p){light=1-galleryAt(p.s)}
  function update(dt,p,quality){
    const off=road(p.s)
    for(let i=0;i<pool.length;i++){
      const g=pool[i],center=i*S+24
      const z=p.s-center-Math.round((p.s-center)/LOOP)*LOOP
      g.visible=Math.abs(z)<367
      if(!g.visible)continue
      g.position.set(road(center)-off,0,z)
      const mesh=g.children[0]
      mesh.layers.mask=Math.abs(z)<146?1|probeFaces(mesh.geometry.boundingBox,g.position.x-p.x,-probeHeight,z,.01):1
    }
    const cover=galleryAt(p.s)
    const sunBand=cover*Math.max(0,Math.min(1,(Math.abs(((p.s-.43*(p.x+9)+80000)%8)-4)-2.57)*2.7))
    light=follow(light,(1-cover)+.41*cover-.32*sunBand,14,dt)
    const rain=p.rain||0,cloud=Math.max(rain,p.overcast?1:0)
    u.rain.value=rain;u.cloud.value=cloud;u.flash.value=p.flash||0
    u.mist.value=(quality==='Eco'?.0063:.00509)*(1+rain*.36)
    u.lightDir.value.set(-51,43,-80).normalize()
    scene.fog.density=u.mist.value*.904
    scene.fog.color.setRGB(.202+.038*cloud-.056*rain,.355-.064*cloud-.024*rain,.455-.094*cloud-.078*rain)
    u.beam.value=cloud*.27+.66*cover
    u.playerX.value=p.x;u.brake.value=p.brake
    u.lamps.value=p.lights?1:0;u.advance.value=p.s;u.worldX.value=off;u.clock.value=p.time
    mat.sun.position.copy(u.lightDir.value)
    mat.sun.intensity=(.28+4.1*light)*(1-.67*cloud)*(1-.53*rain)
    mat.fill.intensity=(.64+1.1*light)*(1-.12*cloud-.39*rain)
    scene.environmentIntensity=(.3+.85*light)*(1-.13*cloud-.27*rain)
    scene.environmentRotation.y=.88+slope(p.s)
    ridge.update(dt,p,quality)
    return cover
  }
  return {update,pool,mat,resetLight,ridge}
}
