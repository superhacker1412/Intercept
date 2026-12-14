import {clamp} from './drive.js'
import {roadFinish} from './roadFinish.js'
import * as T from 'three'
import {HDRLoader} from 'three/addons/loaders/HDRLoader.js'

export function random(seed){
  let x=seed|0
  return ()=>{ x=(Math.imul(x,1664525)+1013904223)>>>0;return x/4294967296 }
}
// High-frequency aggregate, tar and branching repairs. Two independent lengths
// of this sheet are layered over the photographic asphalt with anisotropic mips.
function pavement(){
  const r=random(462622),sheet=document.createElement('canvas'),n=1536
  sheet.width=sheet.height=n
  const ctx=sheet.getContext('2d'),im=ctx.createImageData(n,n)
  for(let i=0;i<im.data.length;i+=4){
    const value=130+(r()+r()-1)*117
    im.data[i]=im.data[i+1]=im.data[i+2]=value;im.data[i+3]=255
  }
  ctx.putImageData(im,0,0)
  function fracture(x,y,a,steps,w){
    ctx.beginPath()
    ctx.moveTo(x,y)
    for(let j=0;j<steps;j++){
      a+=(r()-.5)*.52
      x+=Math.cos(a)*9+(r()-.5)*7;y+=Math.sin(a)*9+(r()-.5)*7
      ctx.lineTo(x,y)
      if(r()<.18)ctx.lineTo(x+r()*12-6,y+r()*12-6)
    }
    ctx.lineWidth=w*3;ctx.strokeStyle='#25221f33';ctx.stroke()
    ctx.lineWidth=w;ctx.strokeStyle='#201f1acc';ctx.stroke()
    if(steps>10)fracture(x,y,a+.84,9,w*.63)
  }
  for(let j=0;j<29;j++)fracture(100+r()*1310,r()*n,r()*.86+1.1,5+Math.floor(r()*28),.7+r()*1.2)
  const t=new T.CanvasTexture(sheet)
  t.wrapS=t.wrapT=T.RepeatWrapping;t.anisotropy=8
  return t
}

// Draw the actual crown silhouettes into a repeating 36 × 96 m light mask.
// One mip chain provides sharp leaf penumbrae and soft pink skylight occlusion.
function canopyShadow(atlas){
  const c=document.createElement('canvas'),r=random(19377)
  c.width=512;c.height=1024
  const ctx=c.getContext('2d'),tile=atlas.width/2
  for(let i=0;i<41;i++){
    const sign=i%2===1?1:-1
    const x=256+sign*(75+r()*188),y=r()*1024,w=131+r()*155,h=127+r()*177,t=i%4
    for(let j=-1;j<=1;j++)for(let k=-1;k<=1;k++){
      const a=x+512*j,b=y+1024*k
      if(a+w<0||a-w>512||b+h<0||b-h>1024)continue
      ctx.save()
      ctx.translate(a,b)
      ctx.rotate(-sign*(1.43+.33*Math.cos(i)))
      ctx.drawImage(atlas,t%2*tile,(t>>1)*tile,tile,tile,-w*.5,-h*.5,w,h)
      ctx.restore()
    }
  }
  const map=new T.CanvasTexture(c)
  map.wrapS=map.wrapT=T.RepeatWrapping
  return map
}
const vert=`
attribute vec3 tint;
attribute float kind;
varying vec3 col;
varying vec3 pos;
varying vec2 st;
flat varying float tag;
void main(){
  col=tint;st=uv;tag=kind;
  vec4 v=modelMatrix*vec4(position,1.);
  pos=v.xyz;
  gl_Position=projectionMatrix*viewMatrix*v;
}`

// Distances encoded in alpha are consumed only by the body-paint cube probe.
const atmosphere=`
varying vec3 col;
varying vec3 pos;
varying vec2 st;
flat varying float tag;
uniform float mist,rain,cloud,flash,mirroring,clock,capture,advance;
uniform vec3 lightDir;
vec4 finish(vec3 rgb,float dist,float alpha){
  vec3 v=(pos-cameraPosition)/max(.01,dist);
  float alignment=max(0.,1.-dot(v,lightDir));
  float bloom=1./(1.+alignment*44.);
  float sunny=1.-cloud;
  // Preserve contrast under the canopy. Distant greens cool into the
  // foothills before the finite scenery pool ends, even in the rear mirror.
  float optical=dist*mist;
  float fog=max(1.-exp(-optical*optical),smoothstep(.88,1.53,optical));
  vec3 haze=mix(vec3(.488,.629,.706),vec3(.512,.567,.63),cloud);
  haze=mix(haze,vec3(.474,.516,.561),rain);
  haze+=sunny*bloom*vec3(.302,.204,.137);
  rgb=mix(rgb,haze,fog);
  float shaft=smoothstep(.33,.87,sin(v.x*44.+v.y*57.)*.28+sin(v.x*17.+v.y*22.)*.26+.5);
  rgb+=sunny*bloom*vec3(1.,.786,.502)*(.213+shaft*.206)*smoothstep(7.,62.,dist);
  rgb+=flash*vec3(.475,.507,.52);
  return vec4(pow(max(rgb,vec3(.0)),vec3(2.2)),capture>.5?dist/(dist+15.):alpha);
}`
const opaque=`
${atmosphere}
uniform sampler2D tarmac,walls,ground,aggregate,shadowMap2D,bark;
uniform float playerX,brake,jetGlow,lamps,beam,worldX;
uniform vec2 jetAxis;
uniform sampler2D reflectionMap;
uniform vec2 frameSize;
// Pixel/stripe overlap. Preserve the integrated energy even when both
// edges of a line fall inside the same pixel at grazing incidence.
float stripe(float offset,float radius,float pixel){
  return clamp((radius-abs(offset)+.5*pixel)/pixel,0.,min(1.,2.*radius/pixel));
}
// Integrate a periodic lane dash over the pixel, including both adjacent
// dashes at the horizon. Local coordinates keep precision on long drives.
float dashCoverage(float s,float radius,float pixel){
  vec2 ends=mod(s+6.,12.)-6.+radius+vec2(-.5,.5)*pixel;
  vec2 cycles=floor(ends/12.);
  vec2 area=cycles*(2.*radius)+min(ends-cycles*12.,vec2(2.*radius));
  return clamp((area.y-area.x)/pixel,0.,1.);
}
void main(){
  if(mirroring>.5&&pos.y<.025)discard;
  float dist=length(cameraPosition-pos);

  vec3 rgb=col;
  if(tag==1.){
  ${roadFinish}
  }else{
    vec2 q=vec2(pos.x+worldX,advance-pos.z);
    float dap=texture2D(shadowMap2D,(q+pos.y*vec2(-.1,1.7))/vec2(36.,96.)+.5,1.2).a;
    if(tag==4.||tag==12.||tag==14.){
      vec2 uv=st;
      float seam=stripe(mod(uv.x,2.4)-1.2,.012,max(.011,fwidth(uv.x)))+
                 stripe(mod(uv.y,1.2)-.6,.008,max(.011,fwidth(uv.y)));
      vec3 limestone=texture2D(walls,uv*vec2(.246,.311)).rgb;
      float stains=texture2D(ground,uv*vec2(.21,.061)).g;
      rgb*=.31+1.05*limestone-.177*seam+.34*stains;
      if(tag==12.){
        float stonework=texture2D(ground,uv*vec2(.067,.104)).r;
        float mossPatch=.34*sin(uv.x*.26)+.2*sin(uv.x*.75+uv.y)+.4*sin(.073*uv.x)+1.73*stonework;
        float growth=clamp(2.59*stains+1.04*abs(pos.y-1.73)+mossPatch-2.05,0.,1.);
        rgb*=.53+.39*limestone.r+.37*stains+.32*stonework+.27*texture2D(walls,uv*.93).r;
        rgb*=.89+.11*smoothstep(0.,.02,abs(fract(uv.x*.086)-.5));
        rgb*=mix(vec3(.93),vec3(.61,.676,.449),growth);
        rgb*=.66+.337*smoothstep(.01,.69,pos.y);
      }
      if(tag==14.){
        float band=exp(-.45*abs(mod(uv.x+6.,16.)-8.)-.55*abs(pos.y-4.52));
        rgb+=vec3(.52,.426,.28)*band;
        rgb+=vec3(.79,.72,.48)*stripe(pos.y-.81,.048,max(.01,fwidth(pos.y)));
        rgb*=.78;
      }
    }else if(tag==11.){
      float ripple=texture2D(ground,st*vec2(.032,.22)+clock*.009).g;
      float fine=texture2D(walls,st*vec2(.114,.556)-.021*clock).r;
      rgb+=vec3(.12,.14,.15)*(fine+1.4*ripple);
      rgb+=.16*smoothstep(.5,.8,fine+ripple)*(1.-cloud);
      dap=.4;
    }else if(tag==13.){
      vec2 pitch=vec2(.194,.138);
      vec2 grid=abs(mod(st,pitch)-.5*pitch);
      vec2 width=max(fwidth(st),vec2(.002));
      if(min(grid.x,grid.y)>.009||width.x>.27)discard;
    }else if(tag==15.){
      if(abs(st.x-.32+.81*abs(st.y-.5))>.15)rgb=vec3(.11);
    }else if(tag==16.){
      rgb=mix(vec3(.158),vec3(.96,.64,.1),step(.45,fract(st.y*3.+st.x*.99)));
    }else if(tag==9.){
      rgb*=1.57;
      dap=.05;
    }
    rgb*=mix(mix(vec3(1.34,1.21,1.03),vec3(.54,.594,.638),dap),vec3(.936,.959,.981),cloud*.9);
    rgb*=mix(vec3(1.),vec3(.631,.688,.8),rain);
  }
  gl_FragColor=finish(rgb,dist,1.);
}`
const plant=`
${atmosphere}
uniform sampler2D grass,canopy,evergreens,needles,leaves,broadleaf;
uniform float multisample;
varying float facing;
void main(){
  if(mirroring>.5&&pos.y<.02)discard;
  float dist=length(cameraPosition-pos);
  if(tag>=20.){
    vec2 q=st-.5;
    if(dot(q,q)>.25||dist>38.||dist<1.4)discard;
    gl_FragColor=finish(col*(1.-.4*rain),dist,1.);
    return;
  }
  vec2 uv=st;
  if(dist<58.){
    float flex=tag==1.?uv.y:(tag==8.?1.-fract(uv.y*2.):fract(uv.y*2.));
    uv.x+=smoothstep(.26,1.,flex)*sin(st.y*98.+clock*3.)*(tag==1.?.012:.00062);
  }
  vec4 leaf;
  if(tag==1.)leaf=texture2D(grass,uv);
  else if(tag==4.)leaf=texture2D(evergreens,uv);
  else if(tag==5.)leaf=texture2D(needles,uv);
  else if(tag==6.)leaf=texture2D(broadleaf,uv);
  else if(tag==7.||tag==8.)leaf=texture2D(leaves,uv);
  else leaf=texture2D(canopy,uv);
  // Cherry cards meet real branches. Trim the photographed tree base
  // to a taper and remove the root flare from elevated blossom clusters.
  if(tag==3.||tag==9.){
    vec2 patchUV=fract(st*2.);
    float stem=patchUV.y*.052+.003;
    float trunkMask=1.-smoothstep(stem,stem+.006,abs(patchUV.x-.5));
    leaf*=mix(trunkMask,1.,smoothstep(.19,.27,patchUV.y))*smoothstep(.018,.077,patchUV.y);
  }
  // Only the multisampled beauty pass can use fractional sample coverage.
  // Alpha in the street probe stores distance for reflection parallax.
  if(tag==3.||tag==9.||tag==8.||tag==7.)leaf*=smoothstep(.20,.47,facing);
  float cutoff=tag==4.?max(.12,.354-dist*.0015):max(.23,.48-dist*.0025);
  float coverage=1.;
  if(multisample>.5&&capture<.5&&mirroring<.5){
    float band=clamp(.52*fwidth(leaf.a),.08,.9*cutoff);
    coverage=smoothstep(cutoff-band,cutoff+band,leaf.a);
    if(coverage<=0.)discard;
  }else if(leaf.a<cutoff)discard;
  leaf.rgb/=max(.01,leaf.a);

  float lift=smoothstep(2.,12.,pos.y);
  float dapple=sin((pos.z-advance)*.645+pos.y*.27+1.9)*.5+.5;
  vec3 v=(pos-cameraPosition)/max(.01,dist);
  float scatter=1./(1.+max(.0,1.-dot(v,lightDir))*11.);
  float sunny=1.-cloud;
  float bright=.6*scatter+.52*lift;
  vec3 rgb;
  if(tag==3.||tag==7.){
    // Convert just the leaf pigments. Luminance, branch silhouettes and
    // shadowed interiors remain from the photographed crown.
    float flowers=smoothstep(-.006,.045,leaf.g-leaf.r+.008);
    float tone=clamp(leaf.g*1.53-.106,0.,1.);
    vec3 bloom=mix(vec3(.33,.092,.278),vec3(1.04,.42,.737),tone);
    bloom+=smoothstep(.51,.89,leaf.g)*vec3(.21,.41,.266);
    float lantern=bright*sunny*(.175+.62*dapple);
    bloom*=.84+.21*lift;
    bloom+=lantern*vec3(.586,.212,.208);
    rgb=mix(leaf.rgb*vec3(1.12,.78,.91),bloom,flowers)*col;
  }else{
    float opening=smoothstep(.42,.98,dapple)*(.24+.67*smoothstep(-6.,9.,pos.x));
    rgb=leaf.rgb*col*vec3(.78,.71,.65)*(.77+.43*lift);
    rgb+=leaf.g*sunny*(.46+.53*scatter)*opening*col*vec3(.711,.821,.22);
    rgb+=vec3(.036,.019,.032)*(1.-lift);
    rgb=mix(rgb,vec3(dot(rgb,vec3(.27,.55,.18))),.149);
    if(tag==4.||tag==5.)rgb*=vec3(1.024,.829,1.046);
  }
  rgb*=mix(vec3(1.),vec3(.711,.763,.84),rain);
  gl_FragColor=finish(rgb,dist,coverage);
}`

// Wrap all ridges with the viewing direction, independently of the road.
// A periodic height profile gives the skyline. Sample eroded facets along
// the slope rather than painting each column in a single colour.
function ridges(){
  const r=random(928412),w=3072,h=288,c=document.createElement('canvas')
  c.width=w;c.height=h
  const ctx=c.getContext('2d'),raster=ctx.createImageData(w,h),pixels=raster.data
  const profile=new Float32Array(w),seeds=new Float32Array(256*256)
  for(let i=0;i<seeds.length;i++)seeds[i]=r()-.5
  function noise(u,v){
    const x=Math.floor(u),y=Math.floor(v),fx=u-x,fy=v-y
    const a=x&255,b=x+1&255,t=(y&255)*256,k=(y+1&255)*256
    return ((1-fx)*seeds[t+a]+fx*seeds[t+b])*(1-fy)+((1-fx)*seeds[k+a]+fx*seeds[k+b])*fy
  }
  const layers=[
    [99,31,[100,141,173],[168,181,193]],
    [72,23,[71,115,143],[132,152,156]],
    [48,17,[51,88,105],[106,134,119]],
    [29,8,[54,82,81],[92,117,101]]
  ]
  for(let k=0;k<layers.length;k++){
    const [height,relief,dark,lit]=layers[k]
    profile.fill(height)
    for(let j=0;j<9;j++){
      const phase=2*Math.PI*r(),count=Math.round((5+k*3+r()*4)*1.91**j)
      const amplitude=relief*.60**j
      for(let i=0;i<w;i++)profile[i]+=amplitude*Math.sin(phase+2*Math.PI*i*count/w)
    }
    if(k===0)for(let i=0;i<w;i++){
      const shoulder=Math.max(0,1-Math.abs((i/w-.259)/.09))
      profile[i]=Math.max(profile[i],71+Math.min(100,104*shoulder**1.39)+(profile[i]-99)*.31)
    }
    for(let i=0;i<w;i++){
      const summit=profile[i],dx=profile[(i+w-10)%w]-profile[(i+10)%w]
      const limit=Math.ceil(summit+(k>1?3.2*r():0))
      const run=Math.min(.83,Math.max(-.83,dx*.056))
      const foot=k<3?Math.max(0,Math.floor(37-15*k)):0
      for(let y=foot;y<limit;y++){
        const bend=6*noise(i/12,y/17)+1.52*noise(i/3,y/5)
        const u=i-((summit-y)*run*.65+bend)
        const n=noise(u/12,y/29)+.68*noise(u/3,y/12)+.38*noise(u/1.5,y/4)
        const shade=clamp(.44+.16*run+.81*n+.092*r())
        const snow=k===0?clamp((y-144+31*n+.83*bend-9*run)/7):0
        const index=4*((h-1-y)*w+i)
        for(let j=0;j<3;j++){
          const soil=dark[j]+(lit[j]-dark[j])*shade
          const cap=189+49*shade+j*5
          pixels[index+j]=soil+(cap-soil)*snow
        }
        pixels[index+3]=255
      }
    }
  }
  ctx.putImageData(raster,0,0)
  const t=new T.CanvasTexture(c);t.wrapS=T.RepeatWrapping
  return t
}
export async function materials(scene){
  const loader=new T.TextureLoader(),hdr=new HDRLoader()
  const dir='assets/world/'
  const [tarmac,walls,grass,city,sky,ground,canopy,evergreens,needles,bark,leaves,broadleaf]=await Promise.all(['asphalt.jpg','concrete.jpg','grass.webp','city.hdr','sky.hdr','ground.jpg','canopy.png','tree-impostors.webp','needles.webp','pine-bark.webp','leaves.webp','broadleaf.webp'].map(f=>(f.endsWith('.hdr')?hdr:loader).loadAsync(dir+f)))
  for(const t of [canopy,grass,evergreens,needles,leaves,broadleaf])t.premultiplyAlpha=true
  for(const t of [walls,tarmac,ground,bark]){
    t.wrapS=t.wrapT=T.RepeatWrapping
    t.anisotropy=t===tarmac?8:4
  }
  city.mapping=T.EquirectangularReflectionMapping
  scene.environment=city
  scene.environmentIntensity=.75
  const sun=new T.DirectionalLight(0xffedd4,1.76)
  sun.position.set(-19,31,12)
  const fill=new T.HemisphereLight(0xe8f0ff,0x928572,.81)
  scene.add(sun,fill)
  const rain={value:0},clock={value:0},flash={value:0}

  const cloud={value:0},lightDir={value:new T.Vector3(0,.13,-1)}
  const aggregate={value:pavement()}
  const skyShell=new T.Mesh(new T.SphereGeometry(850,40,22),new T.ShaderMaterial({
    side:T.BackSide,depthWrite:false,uniforms:{sky:{value:sky},hills:{value:ridges()},noiseMap:aggregate,rain,clock,flash,cloud,lightDir},
    vertexShader:`varying vec3 dir;
    void main(){dir=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`varying vec3 dir;uniform sampler2D sky,hills,noiseMap;uniform float rain,clock,flash,cloud;uniform vec3 lightDir;
    float stratus(vec2 p){
      vec2 f=fract(p);
      return textureLod(noiseMap,(floor(p)+f*f*(3.-2.*f)+.5)/1536.,0.).r-.51;
    }
    void main(){
      vec3 d=normalize(dir);vec2 uv=vec2(atan(d.z,d.x)*.159154943+.5,asin(max(.01,d.y))*.318309886+.5);
      vec3 c=texture2D(sky,uv).rgb;
      c=c/(.7+c);
      vec2 uvCloud=d.xz/(max(.0,d.y)+.184)*1.67+vec2(.019,.006)*clock;
      mat2 turn=mat2(1.74,1.17,-1.17,1.74);
      float vapor=stratus(uvCloud);
      for(int i=0;i<4;i++){
        uvCloud=turn*uvCloud;
        vapor+=stratus(uvCloud)*(.52*exp2(-float(i)));
      }
      float up=smoothstep(0.,.59,d.y);
      vec3 fair=mix(vec3(.319,.627,.965),vec3(.063,.269,.672),up);
      float hazeCloud=smoothstep(.13,.55,vapor);
      fair=mix(fair,mix(c,vec3(.975,.965,.932),.66),clamp(.49*hazeCloud+.13*c.r,0.,1.));
      float halo=1./(1.+max(.0,1.-dot(d,lightDir))*68.);
      fair+=vec3(.638,.516,.382)*halo*halo;
      c=mix(fair,mix(vec3(.534,.597,.681),mix(vec3(.292,.376,.458),c,.32),up),cloud);
      c+=.257*vapor*cloud*smoothstep(.006,.18,d.y);
      vec3 dark=mix(vec3(.245,.29,.368),vec3(.058,.073,.11),up);
      dark*=clamp(1.+vapor*smoothstep(.006,.19,d.y),.43,1.46);
      c=mix(c,dark,rain);
      vec4 terrain=texture2D(hills,vec2(uv.x,clamp((d.y+.034)*2.61,.0,1.)));
      vec3 land=terrain.rgb*mix(vec3(1.),vec3(.86,.87,.92),cloud);
      land=mix(land,vec3(.416,.469,.541),rain*.57);
      vec3 horizon=mix(vec3(.488,.629,.706),vec3(.512,.567,.63),cloud);
      horizon=mix(horizon,vec3(.474,.516,.561),rain);
      float scatter=1./(1.+max(.0,1.-dot(d,lightDir))*44.);
      float shaft=smoothstep(.33,.87,sin(d.x*44.+d.y*57.)*.28+sin(d.x*17.+d.y*22.)*.26+.5);
      horizon+=(1.-cloud)*scatter*(vec3(.302,.204,.137)+vec3(1.,.786,.502)*(.213+shaft*.206));
      land=mix(horizon,land,smoothstep(.026,.068,d.y));
      c=mix(c,pow(land,vec3(2.2)),terrain.a)+flash*vec3(.79,.89,1.);
      gl_FragColor=vec4(c,1.);
    }`}))
  skyShell.renderOrder=5
  skyShell.layers.enable(2)
  scene.add(skyShell)
  const uniforms={cloud,lightDir,jetGlow:{value:0},jetAxis:{value:new T.Vector2(0,1)},multisample:{value:0}}
  const values={tarmac,walls,grass,ground,canopy,evergreens,needles,bark,leaves,broadleaf,shadowMap2D:canopyShadow(canopy.image),
    mist:.00561,playerX:0,advance:0,worldX:0,brake:0,lamps:1,beam:0}
  for(const [key,value] of Object.entries(values))uniforms[key]={value}
  Object.assign(uniforms,{rain,clock,flash,aggregate,capture:{value:0},mirroring:{value:0},reflectionMap:{value:null},frameSize:{value:new T.Vector2(1,1)}})
  return {main:new T.ShaderMaterial({uniforms,side:T.DoubleSide,vertexShader:vert,fragmentShader:opaque}),
    foliage:new T.ShaderMaterial({uniforms,alphaToCoverage:true,side:T.DoubleSide,vertexShader:'attribute vec3 axis; varying float facing; uniform float clock, advance, rain;\n'+vert.replace('pos=v.xyz;',`
      facing=abs(dot(axis,normalize(cameraPosition-v.xyz)));
      if(kind>=20.){
        float phase=kind-20.;
        float rate=.52+.2*rain;
        float descent=mod(phase-clock*rate,6.);
        v.y+=descent;
        v.x+=.74*sin(phase*.67+clock*1.62)+.36*sin(descent);
        v.z+=.49*cos(phase*1.2+clock*1.3);
        pos=v.xyz;
        gl_Position=projectionMatrix*viewMatrix*v;
        return;
      }
      float h=kind==4.?fract(uv.y*3.):kind==8.?1.-fract(uv.y*2.):kind==1.||kind==5.||kind==6.?uv.y:fract(uv.y*2.);
      float anchor=smoothstep(.06,1.,h);
      float offset=(advance-v.z)*.39+position.x*.33;
      float force=.62+.38*sin(offset*.34-clock*1.57);
      float sway=sin(offset-clock*1.94)+.32*sin(position.z*1.25+clock*3.8);
      float bend=anchor*force*(kind==1.?.103:kind==8.?.227:kind==5.?.056:.141)*(1.+1.05*rain);
      v.x+=bend*(sway+.48);
      v.z+=bend*(.51*sway+.23);
      v.y-=bend*abs(sway)*.17;
      pos=v.xyz;`),fragmentShader:plant}),uniforms,sun,fill}
}
