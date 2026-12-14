import * as T from 'three'
import {road,clamp} from './drive.js'
import {probeFaces,probeHeight} from './probe.js'

// Cross-section in metres. All positions reference the same continuous road
// coordinate as the tyres. Density depends on where the tree was planted,
// never on the position of the camera. The whole circuit is prepared once.
const lap=6144, section=128, count=lap/section, tau=2*Math.PI
const local=s=>s-lap*Math.floor(s/lap)
const asset=name=>new URL('../assets/ridge/'+name,import.meta.url).href
function rng(seed){
  return ()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296)
}

function profile(s){
  const w=tau*local(s)/lap
  return {
    shore:76+18*Math.sin(7*w)+15*Math.cos(13*w-.8)+7*Math.sin(31*w),
    valley:clamp(.44+.61*Math.sin(w*8-.9)+.43*Math.cos(w*17+1.8)),
    wood:clamp(.32+.31*Math.sin(w*28+1)+.46*Math.sin(w*11+.28)+.25*Math.sin(w*17)),
    alder:clamp(.49+.38*Math.sin(19*w)+.32*Math.cos(w*41)+.18*Math.cos(w*167)),
    u:9*w,v:27*w,j:61*w,r:139*w,a:251*w
  }
}

function hill(x,q){
  const east=x>0
  if(!east&&x>-29){
    const d=Math.max(0,-x-9)
    return -.035-.018*d-.043*d*d
  }
  const d=east?x-9.12:-x-q.shore
  if(d<=0)return east?2.935:-7.5
  // Several scales of folded relief. Small gullies die at the toe of the
  // embankment, so neither the wall nor the opposite waterline opens up.
  const ridge=.40+.12*Math.sin(.018*x+q.u)+.105*Math.cos(.031*x+q.v*.6666666667)+.06*Math.cos(.084*x-q.j)
  const cuts=4.4*Math.cos(x*.15+q.j)+2.6*Math.cos(q.r-x*.215)+1.3*Math.sin(q.a+.48*x)
  const rise=(east?9-5*q.valley:2.3)*(1-Math.exp(-d*.086))
  return (east?2.935:-7.5)+rise+Math.min(d,274)*ridge+cuts*clamp(d*.026)
}

const atmos=`
  uniform float rain,cloud,flash,capture,multisample,mirroring;
  uniform vec3 lightDir;
  varying vec3 worldPos;
  varying vec2 st;
  varying vec3 tint;
  vec4 finish(vec3 colour,float coverage){
    vec3 ray=worldPos-cameraPosition;
    float d=length(ray);
    float sun=1.-cloud;
    float phase=1./(1.+44.*max(0.,1.-dot(lightDir,ray/max(.1,d))));
    // The valley lies behind the short-range asphalt shimmer. Keep the
    // ridges legible in the overcast preset and soften them in heavy rain.
    float mist=d*mix(.00246,.00376,rain);
    float f=max(1.-exp(-mist*mist),smoothstep(1.,1.49,mist));
    vec3 sky=mix(vec3(.488,.629,.706),vec3(.512,.567,.63),cloud);
    sky=mix(sky,vec3(.474,.516,.561),rain);
    vec3 rgb=mix(colour,sky,f);
    rgb+=sun*phase*vec3(.388,.258,.18)*smoothstep(13.,180.,d);
    rgb+=flash*vec3(.44,.48,.57);
    return vec4(pow(max(rgb,vec3(0.)),vec3(2.2)),capture>.5?d/(d+15.):coverage);
  }
`
const terrainVertex=`
  varying vec3 worldPos;
  varying vec2 st;
  varying vec3 tint;
  attribute vec3 pigment;
  void main(){
    worldPos=(modelMatrix*vec4(position,1.)).xyz;
    float horizon=smoothstep(406.,623.,length(worldPos.xz));
    worldPos.y=mix(worldPos.y,-19.,horizon);
    st=uv;
    tint=pigment;
    gl_Position=projectionMatrix*viewMatrix*vec4(worldPos,1.);
  }
`
const terrainFragment=atmos+`
  uniform sampler2D ground,cliff;
  void main(){
    vec3 N=normalize(cross(dFdx(worldPos),dFdy(worldPos)));
    vec3 soil=texture2D(ground,st).rgb;
    vec3 rock=texture2D(cliff,st.yx*.47).rgb;
    float crag=smoothstep(.46,.89,abs(N.x)+.125*soil.r);
    vec3 col=mix(soil*vec3(.36,.52,.387),rock*vec3(.64,.62,.565),crag);
    col*=tint*(.85+.46*max(dot(N,lightDir),0.)*(1.-cloud));
    gl_FragColor=finish(col*(1.-.42*rain),1.);
  }
`
const woodVertex=`
  uniform float wind,rain,cloud;
  uniform vec3 lightDir;
  varying vec3 worldPos;
  varying vec2 st;
  varying vec3 tint;
  varying float facing;
  flat varying float tag;
  attribute vec3 profile;
  void main(){
    vec3 point=(instanceMatrix*vec4(position,1.)).xyz;
    vec3 centre=instanceMatrix[3].xyz;
    vec3 N=normalize(mat3(instanceMatrix)*normal);
    float h=max(0.,point.y-centre.y);
    float phase=centre.x*.20+centre.z*.084;
    float gust=sin(wind*1.57+phase)+.39*cos(2.19*wind-.34*phase);
    float leaf=profile.x>0.?1.:0.;
    float freeEnd=leaf*profile.z;
    float flutter=sin(4.02*wind+point.y*1.48+point.x*.77+point.z);
    float bend=(h*.0081+freeEnd*.053)*(1.+1.48*rain);
    point.x+=(.46+gust+freeEnd*flutter*.49)*bend;
    point.z+=(.24*gust-.47*flutter*freeEnd)*bend;
    point.y-=.1*bend*abs(gust);
    worldPos=(modelMatrix*vec4(point,1.)).xyz;
    worldPos.y=mix(worldPos.y,-19.,smoothstep(406.,623.,length(worldPos.xz)));
    st=uv;
    tag=profile.x;
    float light=.81+.33*(1.-cloud)+.22*max(N.y,0.)+mix(.27,.076,cloud)*max(dot(N,lightDir),0.);
    tint=instanceColor*(profile.y*light);
    facing=abs(dot(N,normalize(worldPos-cameraPosition)));
    gl_Position=projectionMatrix*viewMatrix*vec4(worldPos,1.);
  }
`
const woodFragment=atmos+`
  uniform sampler2D bark,leaves,spray,canopy,evergreens,broadleaf,grass;
  varying float facing;
  flat varying float tag;
  void main(){
    vec3 col;
    float coverage=1.;
    if(tag<.5){
      col=texture2D(bark,st).rgb*vec3(.76,.69,.64);
    }else{
      vec4 rgba;
      if(tag<1.5)rgba=texture2D(leaves,st);
      else if(tag<2.5)rgba=texture2D(spray,st);
      else if(tag<3.5)rgba=texture2D(broadleaf,st);
      else if(tag<4.5)rgba=texture2D(grass,st);
      else if(tag<5.5)rgba=texture2D(canopy,st);
      else rgba=texture2D(evergreens,st);
      float alpha=rgba.a;
      if(tag>2.5)alpha*=smoothstep(.012,.174,facing);
      float cutoff=tag>5.5?.248:tag>2.5&&tag<4.5?.267:.357;
      if(multisample>.5&&capture<.5&&mirroring<.5){
        float band=clamp(.6*fwidth(alpha),.054,cutoff*.87);
        coverage=smoothstep(cutoff-band,cutoff+band,alpha);
        if(coverage<=0.)discard;
      }else if(alpha<cutoff)discard;
      // All transparent atlases are mipmapped in premultiplied colour.
      // Undo premultiplication only after sampling to avoid bright fringes.
      vec3 raw=rgba.rgb/max(.02,rgba.a);
      float l=dot(raw,vec3(.28,.57,.15));
      col=mix(vec3(l),raw,.68)*vec3(.74,.846,.706);
      if(tag<1.5||tag>4.5)col*=1.10;else if(tag>2.5)col*=vec3(1.19,1.06,.76);
      if(tag>1.5&&tag<2.5)col*=vec3(.88,1.,1.08);
    }
    gl_FragColor=finish(col*tint*(1.-rain*.42),coverage);
  }
`

const xList=[9.1,9.6,10.4,11.6,13,15,18,22,26,31,37,43,50,59,68,79,91,104,118,133,151,170,192,215,240,266,295,327,362,400,442,488,538,596,650]

// Sample the two triangles used to draw each slope instead of the smoother
// height field behind the mesh. Even distant trunks stay rooted in the cut.
function rootOn(geo,start){
  const verts=geo.attributes.position.array,n=xList.length,h=section/4+1
  return (x,s)=>{
    const j=clamp(Math.floor((s-start)/4),0,h-2),v=clamp((s-start)/4-j)
    const k=((x<0?0:h)+j)*n*3
    const sign=x<0?-1:1
    const at=x+road(s)-road(start)-verts[k]-(verts[k+3*n]-verts[k])*v
    let i=k
    while(i<k+3*(n-2)&&(verts[i+3]-verts[k]-at)*sign<0)i+=3
    const u=clamp((at+verts[k]-verts[i])/(verts[i+3]-verts[i]))
    const a=verts[i+1],b=verts[i+4],c=verts[i+3*n+1],d=verts[i+3*n+4]
    return u+v<1?a+u*(b-a)+v*(c-a):d+(1-u)*(c-d)+(1-v)*(b-d)
  }
}

function terrain(start){
  const rows=section/4,n=xList.length
  const a=[],uv=[],colour=[],indices=[]
  const offset=road(start)
  for(const sign of [-1,1]){
    for(let j=0;j<=rows;j++){
      const s=start+j*4,q=profile(s)
      for(let i=0;i<n;i++){
        const x=sign*(sign<0&&i===0?8.8:xList[i]),y=hill(x,q)
        const k=a.length/3
        a.push(road(s)-offset+x,y,start-s)
        uv.push(x*.123,s/8)
        const light=.55+.11*Math.cos(.17*x-q.r)+.12*Math.sin(.082*x+q.j)
        colour.push(light*.84,light,light*.91)
        if(i&&j)indices.push(k-n-1,k-n,k-1,k-1,k-n,k)
      }
    }
  }
  const g=new T.BufferGeometry()
  g.setAttribute('position',new T.Float32BufferAttribute(a,3))
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
  g.setAttribute('pigment',new T.Float32BufferAttribute(colour,3))
  g.setIndex(indices)
  return g
}

// The player's own UltraDrive woody meshes already contain bark seams,
// ramified leaders and bent leaf sprays. Store each species only once.
async function nativeTree(name,height,pine=false){
  const response=await fetch(asset(name+'.tree'))
  if(!response.ok)throw Error('Missing ridge tree '+name)
  const bytes=await response.arrayBuffer()
  const [header,n,k]=new Uint32Array(bytes,0,3)
  if(header!==827605586||bytes.byteLength!==12+n*48+k*2)throw Error('Bad ridge tree '+name)
  const d=new Float32Array(bytes,12,n*12)
  const p=[],normal=[],profile=[],uv=[]
  const scale=1/height
  let radius=0
  // Pine: read only nine stem rings. The crown is built below.
  for(let i=0;i<(pine?81:n);i++){
    const j=i*12,isLeaf=d[j+11]>.1
    let y=d[j+1]*scale
    if(!isLeaf&&y<.02)y-=.105
    p.push(d[j]*scale,y,d[j+2]*scale)
    radius=Math.max(radius,Math.hypot(d[j],d[j+2])*scale)
    normal.push(d[j+3],d[j+4]+(isLeaf?.28:0),d[j+5])
    uv.push(d[j+6],d[j+7])
    const light=isLeaf?.56+.42*y:.49+.33*y
    profile.push(isLeaf?1:0,light*d[j+8],isLeaf?clamp(y*1.18+.08):0)
  }
  if(pine)return redPine(p,normal,profile,uv,new Uint16Array(bytes,12+n*48,384))
  const geo=cutout(p,normal,profile,uv,new Uint16Array(bytes,12+n*48,k))
  const reflected=stemIndex(6)
  for(let i=54;i<n;){
    if(!profile[i*3]){i++;continue}
    reflected.push(i,i+2,i+3,i+2,i+5,i+3)
    i+=6
  }
  probeIndex(geo,reflected)
  geo.userData.radius=radius
  return geo
}
// Reuse the native pine's curved stem, replacing its thin silhouette cards
// with a crown of folded needle sprays. Drooping tips break the tier pattern.
function redPine(p,n,shade,uv,stem){
  const index=[...stem],sample=rng(13801),reflected=stemIndex(9)
  const centres=Array.from({length:9},(_,j)=>{
    const a=new T.Vector3()
    for(let i=0;i<8;i++)a.add(new T.Vector3().fromArray(p,3*(9*j+i)))
    return a.divideScalar(8)
  })
  function sprig(o,angle,length,slope,roll,light,primary=true){
    const i=p.length/3
    if(primary)reflected.push(i,i+1,i+4,i+1,i+5,i+4)
    const dir=new T.Vector3(Math.cos(angle),slope,Math.sin(angle))
    const axis=new T.Vector3(-dir.z,0,dir.x)
    const t=axis.multiplyScalar(Math.cos(roll)).addScaledVector(new T.Vector3(0,1,0),Math.sin(roll))
    const tile=sample()*4|0,u=(tile%2)*.5+.01,v=(tile>>1)*.5+.012
    const width=(.65+.33*sample())*length
    for(let j=0;j<=2;j++)for(let f=0;f<=1;f++){
      const k=j*.5,i=p.length/3
      const x=o.clone().addScaledVector(dir,length*k).addScaledVector(t,width*(f-.5))
      p.push(x.x,x.y-(j===1?.1*length:0),x.z)
      n.push(dir.x,.63+.65*k,dir.z)
      shade.push(2,light*(.58+.57*k),k)
      uv.push(u+.476*f,v+.471*k)
      if(j&&f)index.push(i-3,i-2,i-1,i-1,i-2,i)
    }
  }
  for(let j=0;j<=18;j++){
    const phase=j/18
    const y=.25+phase*.713
    const id=Math.max(1,centres.findIndex(a=>a.y>y))
    const a=centres[id-1],b=centres[id]
    const foot=a.clone().lerp(b,(y-a.y)/(b.y-a.y))
    const count=7-(j>>3),spin=tau*sample()
    for(let i=0;i<count;i++){
      const dir=spin+tau*(i+sample()*.43)/count
      const len=(1-.62*phase-.28*phase*phase)*(.126+.093*sample())
      const pitch=.29*phase-.34+.4*sample(),light=.48+.41*phase+.17*sample()
      sprig(foot,dir,len,pitch,(sample()-.5)*.83,light)
      sprig(foot,dir+.04,len*.95,pitch+.11,1.3+.46*sample(),light)
      if(i%2===0){
        const tip=foot.clone().addScaledVector(new T.Vector3(Math.cos(dir),pitch,Math.sin(dir)),len*.55)
        sprig(tip,dir+.5*sample()-.25,len*.49,-.73*sample(),2*sample(),light,false)
      }
    }
  }
  const g=cutout(p,n,shade,uv,index)
  probeIndex(g,reflected)
  g.userData.radius=.259
  return g
}
function cutout(p,n,shade,uv,index){
  const g=new T.BufferGeometry()
  g.setAttribute('position',new T.Float32BufferAttribute(p,3))
  g.setAttribute('normal',new T.Float32BufferAttribute(n,3))
  g.setAttribute('profile',new T.Float32BufferAttribute(shade,3))
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
  g.setIndex(index instanceof Uint16Array?new T.BufferAttribute(index,1):index)
  return g
}

// The six tiny paint reflections only need the outline of each spray.
// Share vertices, transforms and wind with the primary view. The reduced
// index set is constant across the circuit, never selected by distance.
function stemIndex(rings){
  const index=[]
  for(let j=0;j<rings-1;j++)for(let side=0;side<8;side+=2){
    const i=j*9+side
    index.push(i,i+2,i+9,i+9,i+2,i+11)
  }
  return index
}
function probeIndex(g,reflection){
  const full=g.index.count
  g.userData.full=full
  g.setIndex([...g.index.array,...reflection])
  g.setDrawRange(0,full)
}
function selectReflections(renderer,scene,camera,g){
  if(camera.layers.isEnabled(2))g.setDrawRange(g.userData.full,g.index.count-g.userData.full)
}
function resetIndex(renderer,scene,camera,g){
  if(camera.layers.isEnabled(2))g.setDrawRange(0,g.userData.full)
}

// Fixed, intersecting branch fans for the verge and the far bank. Only distant
// stands use a crown atlas. No card rotates towards the player or the mirror.
function fans(kind){
  const p=[],n=[],shade=[],uv=[],index=[]
  const cluster=kind===3||kind===4
  const sheets=cluster?kind===3?5:3:2
  for(let j=0;j<sheets;j++){
    const a=Math.PI*j/sheets,c=Math.cos(a),s=Math.sin(a)
    let tag=kind,x0=.005,y0=.005,w=.99,h=.99,bottom=-.08
    if(kind===3&&j%3!==0){tag=1;x0=.012+(j%2)*.5;y0=.012;w=.476;h=.476}
    else if(kind===3){w=.49}
    if(kind===5){
      x0=.006+.5*(j%2);y0=.006+.5*j;w=.488;h=.488;bottom=-.15
    }
    if(kind===6){
      x0=.004+(j%2)/9;y0=.007+1/3;w=1/9-.008;h=1/3-.014;bottom=-.11
    }
    for(let r=0;r<=1;r++)for(let edge=0;edge<2;edge++){
      const along=(edge-.5)*(r&&kind===3?.84:1)
      const forward=cluster?(j%2?-.13:.13)*r:0
      const ix=p.length/3
      p.push(c*along+s*forward,r?(1-.048*j):bottom,s*along-c*forward)
      n.push(s,.07,-c)
      uv.push(x0+edge*w,y0+r*h)
      shade.push(tag,r?(kind===4?1.24:kind===3?1.03:.85):cluster?.245:.37,r)
      if(edge&&r)index.push(ix-3,ix-2,ix-1,ix-2,ix,ix-1)
    }
  }
  const g=cutout(p,n,shade,uv,index)
  if(cluster){
    const second=kind===3?12:6
    probeIndex(g,[...index.slice(0,6),...index.slice(second,second+6)])
  }
  return g
}

function grove(start,models,ground){
  const sample=rng(90757+start*53)
  const rows=models.map(()=>[])
  const base=road(start)
  // Sections have independent random streams. The grove remains identical
  // across the lap seam, moving in reverse or switching weather.
  function place(type,x,y,s,width,height,light){
    const variation=sample()
    const red=.84+.21*variation,blue=.81+.39*(1.-variation)
    const angle=sample()*tau
    rows[type].push([road(s)-base+x,y,start-s,width,height,angle,light*red,light,light*blue])
  }
  function tree(x,s,q,small){
    const pine=!small&&sample()>.73-.38*q.alder
    const type=pine?2:sample()<.61?0:1
    const h=small?1.1+sample()*3.8:pine?11+sample()*14:7.5+sample()*10
    const d=Math.abs(x)-10.42
    const width=Math.min(h*(.81+sample()*.54)*(small?1.43:1),d/(1.17*models[type].userData.radius))
    const y=ground(x,s)-h*(small?.37:.01)
    if(width<.85||y<-6.6)return
    const light=(small?.88:.78)*(.68+sample()*.41)*(.73+.46*q.alder)
    place(type,x,y,s,width,h,light)
  }
  // Broken gaps above the lake and dense evergreens on exposed rocky slopes.
  for(let j=0;j<32;j++){
    const s=start+4*j+.5+sample()*3,q=profile(s)
    if(sample()<.81)tree(15.4+sample()*4.6,s,q,false)
    if(sample()<.63)tree(23+sample()*6.7,s+1.3,q,false)
    if(sample()<.48)tree(32+sample()*4.1,s+.3,q,false)
    if(sample()<q.wood*.89)tree(-15.5-sample()*3.7,s,q,false)
    if(sample()<q.wood*.65)tree(-13-sample()*2.3,s+1.2,q,true)
    if(sample()<.87)tree(12.75+sample()*3.51,s+.5,q,true)
  }
  for(let j=0;j<370;j++){
    const s=start+(j+sample())*section/370,q=profile(s)
    const light=(.64+.43*q.alder)*(.57+sample()*.6)
    for(const sign of [-1,1]){
      const x=sign*(9.44+sample()*.79)
      const height=(.28+sample()*.91)*(sign===1?1:.63)
      place(4,x,ground(x,s)-.041,s,Math.min(.58+.97*sample(),2*(Math.abs(x)-9.05)),height,light*.88)
      if(j%2)continue
      const y=sign*(10.38+sample()*1.8)
      const h=.56+sample()*(sign===1?1.8:.44+q.wood*1.76)
      place(3,y,ground(y,s)-.073,s,Math.min(1.63*h,2*(Math.abs(y)-9.4)),h,light*.87)
      if(j%4===0&&sign===1){
        const d=13.7+sample()*7,v=1.06+sample()*4.17
        place(3,d,ground(d,s)-.23,s,1.54*v,v,light*.76)
      }
    }
  }
  for(const side of [1,-1]){
    for(let row=0;row<34;row++){
      const length=row<15?6:row<24?9:13
      const d=(row<15?row*6:row<24?90+(row-15)*9:171+(row-24)*13)
      const n=Math.ceil(section/length)
      for(let j=0;j<n;j++){
        const s=start+(j+.05+.9*sample())*section/n,q=profile(s)
        const x=(side>0?39:q.shore+6)+d+length*sample()
        const y=ground(x*side,s)
        if(y<-5.94)continue
        const broad=sample()<.42+.30*q.alder
        const h=(broad?13+sample()*11:15+sample()*18)*(1+.56*d/300)
        const w=h*(broad?.92+.44*sample():.43+.23*sample())
        const k=.43+.48*sample()+.16*q.alder
        place(broad?5:6,x*side,y-.14*h,s,w,h,k)
      }
    }
  }
  return rows
}

async function uniforms(u){
  const loader=new T.TextureLoader()
  const shared={...u}
  const weather={rain:0,cloud:1,lightDir:new T.Vector3(.4,.6,-.7),capture:0,mirroring:0,multisample:0,flash:0,wind:0}
  for(const key in weather)shared[key]??={value:weather[key]}
  await Promise.all(Object.entries({
    spray:'boughs.webp',cliff:'rock_face_03_Diffuse.jpg',ground:'ground.jpg',
    bark:'pine-bark.webp',canopy:'canopy.png',evergreens:'tree-impostors.webp',
    broadleaf:'broadleaf.webp',grass:'grass.webp',leaves:'leaves.webp'
  }).map(async ([key,file])=>{
    if(shared[key]?.value)return
    const url=key==='cliff'||key==='spray'?asset(file):new URL('../assets/world/'+file,import.meta.url).href
    const t=await loader.loadAsync(url)
    if(['bark','cliff','ground'].includes(key))t.wrapS=t.wrapT=T.RepeatWrapping
    else t.premultiplyAlpha=true
    t.anisotropy=2
    shared[key]={value:t}
  }))
  return shared
}

function makeSection(i,models,ground,leaves){
  const start=section*i
  const group=new T.Group()
  group.name='Tama ridge '+i
  const rock=new T.Mesh(terrain(start),ground)
  rock.geometry.computeBoundingBox()
  rock.userData.box=rock.geometry.boundingBox
  group.add(rock)
  const rows=grove(start,models,rootOn(rock.geometry,start))
  const m=new T.Matrix4(),colour=new T.Color(),scale=new T.Vector3()
  for(let j=0;j<rows.length;j++){
    const instances=rows[j]
    if(!instances.length)continue
    const mesh=new T.InstancedMesh(models[j],leaves,instances.length)
    mesh.name=['Maple','Beech','Red pine','Alder hedge','Sedge','West slope oak','Hill pine'][j]
    for(let k=0;k<instances.length;k++){
      const [x,y,z,w,h,a,r,g,b]=instances[k]
      mesh.setMatrixAt(k,m.makeRotationY(a).scale(scale.set(w,h,w)).setPosition(x,y,z))
      mesh.setColorAt(k,colour.setRGB(r,g,b))
    }
    if(mesh.geometry.userData.full){
      mesh.onBeforeRender=selectReflections
      mesh.onAfterRender=resetIndex
    }
    mesh.renderOrder=j<3?.75:1
    mesh.computeBoundingBox()
    mesh.computeBoundingSphere()
    mesh.boundingSphere.radius+=2
    mesh.userData.box=mesh.boundingBox
    group.add(mesh)
  }
  return group
}

export async function createRidge(scene,world={}){
  const [u,maple,beech,pine]=await Promise.all([
    uniforms(world),nativeTree('Rounded',18.9),nativeTree('Sakura',18.9),nativeTree('NativePineA',28.4,true)
  ])
  const models=[maple,beech,pine,fans(3),fans(4),fans(5),fans(6)]
  const ground=new T.ShaderMaterial({uniforms:u,side:T.DoubleSide,vertexShader:terrainVertex,fragmentShader:terrainFragment})
  const leaves=new T.ShaderMaterial({uniforms:u,side:T.DoubleSide,alphaToCoverage:true,vertexShader:woodVertex,fragmentShader:woodFragment})
  const groups=Array.from({length:count},(_,i)=>makeSection(i,models,ground,leaves))
  scene.add(...groups)
  function update(dt,p){
    u.wind.value=p.time
    if(!world.cloud)u.cloud.value=Math.max(p.rain||0,p.overcast?1:0)
    if(!world.rain)u.rain.value=p.rain||0
    if(!world.flash)u.flash.value=p.flash||0
    const s=local(p.s),centre=road(s)
    for(let i=0;i<count;i++){
      const start=section*i
      const z=s-start-Math.round((s-start-section*.5)/lap)*lap
      const group=groups[i]
      // Past the circular horizon the ridge is already below the water and
      // fully hazed. Pruning here has no effect on any colour or cube face.
      group.visible=Math.abs(z-section*.5)<section*.5+677
      if(!group.visible)continue
      const x=road(start)-centre
      group.position.set(x,0,z)
      for(const mesh of group.children){
        mesh.layers.mask=1|probeFaces(mesh.userData.box,x-p.x,-probeHeight,z,1.7)
      }
    }
  }
  return {update}
}


