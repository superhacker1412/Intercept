import * as T from 'three'
import {createCameraMount} from './camera.js'
import {isMobile} from './controls.js'
import {clamp,follow,slope} from './drive.js'
import {createLens} from './lens.js'
import {firstFaceLayer,probeHeight} from './probe.js'

const mobileBuild=isMobile()

// UltraDrive's Riverbend cruise and nitro presets, evaluated in km/h. Work in seconds so
// that the effect has the same strength at 30, 60 or 120 Hz. No frame history.
function createSpeedLens(cam,u){
  const point=new T.Vector3(),center=u.focusUV.value
  let amount=0,lens=0,jet=0
  return function update(p,dt,level,cut){
    const kmh=3.6*Math.abs(p.speed)
    if(cut||!level||(kmh<.1&&!p.shakePulse)||dt<=0){
      amount=lens=jet=u.nitroMix.value=u.shutter.value=u.distortion.value=u.phase.value=0
      center.set(.5,.5)
      return
    }
    const cruise=clamp((kmh-10)/140)
    const active=p.nitroActive?1:0
    jet=follow(jet,active,active>jet?7:2.5,dt)
    if(!active&&jet<.0001)jet=0
    const target=Math.max(cruise**.7+.25*clamp((kmh-150)/130),jet*.95)
    const glass=Math.max(.2*cruise**1.5+.8*T.MathUtils.smoothstep(kmh,150,260),jet*.95)
    amount=follow(amount,target,target>amount?4:6,dt)
    lens=follow(lens,glass,glass>lens?3:6,dt)
    if(!target&&amount<.001)amount=lens=0
    u.phase.value+=dt*(.8+2.2*amount)
    // 74% on the original slider corresponds to the reference preset.
    const strength=clamp(level)/.74
    u.nitroMix.value=jet
    u.shutter.value=amount*strength
    u.distortion.value=(.2-.33*jet)*lens*strength
    // The road scrolls through the player. Reconstruct world velocity to
    // track the vanishing point in a bend, independently of the body yaw.
    const along=Math.sign(p.speed)*Math.sqrt(Math.max(0,p.speed*p.speed-p.vx*p.vx))
    const tangent=slope(p.s)
    if(p.laneAssist===false){
      const inv=1/Math.hypot(1,tangent)
      point.set((tangent*along+p.vx)*inv,0,(tangent*p.vx-along)*inv)
    }else point.set(tangent*along+p.vx,0,-along)
    let x=.5,y=.5
    if(point.lengthSq()>4){
      point.normalize().multiplyScalar(500).add(cam.position).project(cam)
      if(point.z<1){
        x=clamp(.5+point.x*.5,.30,.70)
        y=clamp(.5+point.y*.5,.35,.70) // WebGL UV origin is bottom left.
      }
    }
    center.x=follow(center.x,x,4,dt)
    center.y=follow(center.y,y,4,dt)
  }
}
const fragmentShader=`
precision highp float;
varying vec2 coord;
uniform sampler2D colorBuffer, zBuffer, lensMap;
uniform vec2 texel;
uniform mat4 clipToCar;
uniform vec2 focusUV;
uniform float shutter,distortion,phase,nitroMix;
uniform int blurTaps;
uniform float gain;
uniform float quality;
uniform float edgeBlend;
uniform float impact;
uniform float rain,clock,cover;
float hash(vec2 p){
  vec3 v=fract(p.xyx*vec3(.123,.143,.157));
  v+=dot(v,v.yzx+32.27);
  return fract((v.x+v.y)*v.z);
}
// Small beads, attached to the chase lens. Disperse towards the edge under airflow.
vec3 beads(vec2 uv){
  vec2 xy=(uv-.5)*vec2(texel.y/texel.x,1.);
  vec2 q=mat2(.914,.406,-.406,.914)*xy*16.;
  vec2 id=floor(q);
  float n=hash(id+vec2(41.7,8.128));
  float age=fract(n*23.+clock*(.22+.57*hash(id.yx+7.82)));
  vec2 c=.156+.69*vec2(hash(id+vec2(4.23,19.5)),hash(id.yx-vec2(36.57,4.8)));
  c-=vec2(-.047,.134)*age*age*age;
  vec2 rel=mat2(.914,-.406,.406,.914)*(fract(q)-c);
  rel.y*=.75+.32*hash(id.yx*4.4)-.11*age;
  float radius=(.019+.124*n*n)*smoothstep(.0,.074,age)*(1.-smoothstep(.53,.91,age));
  float f=length(rel)/max(.0001,radius);
  float amount=(1.-smoothstep(.64,1.,f))*smoothstep(.087,.49,length(uv-.5))*step(hash(id+9.3),.27+.35*rain);
  return vec3(rel,amount*rain*(1.-cover*.92));
}
float lum(vec3 rgb){return dot(rgb,vec3(.299,.587,.114));}
// Edge detection uses perceptual contrast. Blend the original HDR samples
// before tone mapping, without smearing road texture or borrowing old frames.
float edgeLuma(vec3 rgb){return sqrt(clamp(lum(rgb),0.,1.));}
float edgeTap(vec2 uv){return edgeLuma(textureLod(colorBuffer,uv,0.).rgb);}
vec3 resolveEdge(vec2 uv){
  vec3 c=texture2D(colorBuffer,uv).rgb;
  vec2 x=vec2(texel.x,0.),y=vec2(0.,texel.y);
  float n=edgeTap(uv+y),s=edgeTap(uv-y),e=edgeTap(uv+x),w=edgeTap(uv-x),l=edgeLuma(c);
  float high=max(l,max(max(n,s),max(e,w)));
  float low=min(l,min(min(n,s),min(e,w)));
  float span=high-low;
  if(span<max(.029,high*.126))return c;
  float ne=edgeTap(uv+y+x),nw=edgeTap(uv+y-x),se=edgeTap(uv-y+x),sw=edgeTap(uv-y-x);
  float h=abs(nw+sw-2.*w)+2.*abs(n+s-2.*l)+abs(ne+se-2.*e);
  float v=abs(nw+ne-2.*n)+2.*abs(w+e-2.*l)+abs(sw+se-2.*s);
  bool horizontal=h>=v;
  float plus=horizontal?n:e,minus=horizontal?s:w;
  bool positive=abs(plus-l)>=abs(minus-l);
  float other=positive?plus:minus;
  vec2 normal=(horizontal?y:x)*(positive?1.:-1.);
  vec2 tangent=horizontal?x:y;
  vec2 mid=uv+.5*normal;
  float threshold=max(.007,.24*abs(other-l)),mean=.5*(other+l);
  // Locate the ends of a staircase on either side, stopping early at corners.
  float a=1.,b=1.;
  float la=edgeTap(mid-tangent)-mean,lb=edgeTap(mid+tangent)-mean;
  for(int i=0;i<3;i++){
    if(min(abs(la),abs(lb))>=threshold)break;
    float stride=i==0?1.5:i==1?2.:3.5;
    if(abs(la)<threshold){a+=stride;la=edgeTap(mid-a*tangent)-mean;}
    if(abs(lb)<threshold){b+=stride;lb=edgeTap(mid+b*tangent)-mean;}
  }
  if(abs(la)<threshold)a+=4.;
  if(abs(lb)<threshold)b+=4.;
  float nearEnd=a<=b?la:lb;
  float shift=(nearEnd*(l-mean)<0.)?.5-min(a,b)/(a+b):0.;
  float average=(2.*(n+s+e+w)+nw+ne+sw+se)/12.;
  float thin=smoothstep(0.,1.,abs(average-l)/span);
  shift=max(shift,.44*thin*thin);
  return mix(c,textureLod(colorBuffer,uv+normal*shift,0.).rgb,edgeBlend);
}
bool onCar(vec2 uv){
  float depth=textureLod(zBuffer,uv,0.).r;
  if(depth>.996)return false;
  vec4 p=clipToCar*vec4(uv*2.-1.,depth*2.-1.,1.);
  vec3 m=p.xyz/p.w;
  // Include the extended aero surfaces and allow a little suspension travel.
  return abs(m.x)<1.205 && abs(m.z-.035)<2.59 && m.y>.009 && m.y<1.49;
}
vec2 lensUV(vec2 uv,float radius2,float power){
  return .5+(uv-.5)*(1.+power*radius2)/(1.+power);
}
float rays(vec2 radial,float edge){
  float spoke=atan(-radial.y,radial.x+1.e-7)*15.278875;
  float id=fract(sin(floor(spoke)*127.1)*43758.5453);
  float line=1.-smoothstep(0.,.08,abs(fract(spoke)-.5));
  float pos=fract(length(radial)*1.4-phase*(id+.6)+id*7.);
  float envelope=smoothstep(0.,.08,pos)*(1.-smoothstep(.1,.45,pos));
  return line*envelope*smoothstep(.8,.95,id)*edge*edge*smoothstep(.2,.9,shutter)*mix(.18,.21,nitroMix);
}
vec3 photo(inout vec2 uv){
  if(shutter<=.001)return resolveEdge(uv);
  vec2 scale=vec2(texel.y/texel.x,1.);
  vec2 offset=(uv-.5)*scale,original=uv;
  float radius2=4.*dot(offset,offset)/dot(scale,scale);
  // Warp the full image just once, including the UV for the later glow pass.
  uv=lensUV(original,radius2,distortion);
  vec2 radial=uv-focusUV,metric=radial*scale;
  float clearRadius=mix(.20,.15,nitroMix);
  float shield=radial.y<0.?mix(.45,1.,nitroMix):1.;
  float edge=smoothstep(clearRadius,clearRadius+.5,length(metric*vec2(1.,shield)));
  float amount=shutter*edge;
  if(amount<=.001||onCar(uv))return resolveEdge(uv);
  float mixBlur=smoothstep(0.,.2,amount);
  vec3 base=vec3(0.);
  if(mixBlur<1.){
    base=resolveEdge(uv);
    float chroma=mix(.035,.14,nitroMix);
    vec2 red=lensUV(original,radius2,distortion*(1.+chroma));
    vec2 blue=lensUV(original,radius2,distortion*(1.-chroma));
    vec2 fringe=vec2(textureLod(colorBuffer,red,0.).r,textureLod(colorBuffer,blue,0.).b);
    base.rb=mix(base.rb,fringe,smoothstep(0.,.015,abs(distortion)));
  }
  vec2 motion=radial*(mix(.09,.4,nitroMix)*amount);
  float rayLength=mix(2.6,2.2,nitroMix),smear=mix(.15,.35,nitroMix);
  vec2 pixel=gl_FragCoord.xy+fract(phase*7.31)*64.;
  float jitter=fract(52.9829189*fract(dot(pixel,vec2(.06711056,.00583715))));
  vec3 color=vec3(0.),weights=vec3(0.),glow=vec3(0.);
  for(int i=0;i<16;i++){
    if(i>=blurTaps)break;
    float t=(float(i)+fract(jitter+float(i)*.61803399))/float(blurTaps);
    vec2 tap=uv-motion*t;
    // Stop at the silhouette so the rear wing never trails onto the asphalt.
    if(onCar(tap))break;
    vec3 w=mix(vec3(.5),vec3(1.-t,1.-abs(t*2.-1.),t),smear);
    color+=w*textureLod(colorBuffer,tap,0.).rgb;
    weights+=w;
    if(quality>.5)glow+=textureLod(lensMap,uv-motion*(t*rayLength),1.4).rgb;
  }
  if(weights.x==0.)return resolveEdge(uv);
  vec3 result=mix(base,color/weights,mixBlur);
  // The half-resolution radiance map is linear HDR, before bloom gain.
  result+=glow*(.085*mix(1.15,3.,nitroMix)*amount/float(blurTaps));
  return result+vec3(.75,.9,1.)*rays(metric,edge);
}
void main(){
  vec2 uv=coord;
  vec3 drop=rain>.01?beads(uv):vec3(0.);
  vec2 sourceUV=uv-drop.xy*drop.z*.15;
  vec3 c=max(photo(sourceUV),vec3(0.))*gain;
  if(quality>.5){
    vec2 tap=texel*1.56;
    float occ=textureLod(lensMap,sourceUV+tap,.0).a+textureLod(lensMap,sourceUV-tap,.0).a;
    tap.y*=-1.;
    occ+=textureLod(lensMap,sourceUV+tap,.0).a+textureLod(lensMap,sourceUV-tap,.0).a;
    c*=1.-.25*occ;
    vec3 warm=textureLod(lensMap,sourceUV,1.4).rgb*.085+textureLod(lensMap,sourceUV,3.6).rgb*.143;
    c+=warm*(.69+rain*.39+cover*.45);
  }
  c+=drop.z*(.008+max(.0,drop.y-.55*drop.x)*.68);
  // Neutral mids, soft highlight shoulder. Keep the camera response stable in shadow.
  vec3 d=max(vec3(0.),c-.60);
  c=min(c,.60)+.40*d/(d+.40);
  c=pow(c,vec3(.454545));
  float l=lum(c);
  c=mix(vec3(l),c,.954-.093*rain);
  c=(c-.42)*(1.038+.064*rain)+.428;
  c+=mix(vec3(.003,.001,.003),vec3(-.022,.002,.027),rain)*(1.-l)+vec3(.012,.002,-.003)*l;
  c+=(hash(gl_FragCoord.xy)-.5)*.0039;
  vec2 rel=(uv-.5)*2.;
  float v=dot(rel,rel);
  c*=1.-.058*v*v;
  c+=impact*vec3(.225,.034,.009)*v;
  gl_FragColor=vec4(c,1.);
}`
export function createGraphics(canvas){
  const renderer=new T.WebGLRenderer({canvas,powerPreference:'high-performance',antialias:false,alpha:false,stencil:false})
  renderer.debug.onShaderError=(gl,program,vertex,fragment)=>{
    throw Error(['Failed to compile a graphics program.',gl.getProgramInfoLog(program),
      gl.getShaderInfoLog(vertex),gl.getShaderInfoLog(fragment)].filter(Boolean).join('\n'))
  }
  renderer.info.autoReset=false
  const scene=new T.Scene()
  const cam=new T.PerspectiveCamera(60,1,.075,1250)
  cam.layers.enable(1)
  const reflected=new T.PerspectiveCamera()
  const mirror=new T.WebGLRenderTarget(4,4,{type:renderer.extensions.has('EXT_color_buffer_float')?T.HalfFloatType:T.UnsignedByteType})
  const aim=new T.Vector3()
  // Capture the local street, traffic, sky and canopies. The shell is traced separately.
  const env=new T.WebGLCubeRenderTarget(384,{generateMipmaps:true,minFilter:T.LinearMipmapLinearFilter,
    type:renderer.extensions.has('EXT_color_buffer_float')?T.HalfFloatType:T.UnsignedByteType})
  const cube=new T.CubeCamera(.15,1150,env)
  cube.layers.set(2)
  // Three shares a single Layers instance across faces by default.
  cube.children.forEach((child,i)=>{
    child.layers=new T.Layers()
    child.layers.set(2)
    child.layers.enable(firstFaceLayer+i)
  })
  let probeT=-1,probeS=-100,probeRain=-1,probeCloud=-1
  let surface,reflectionDetail=2
  const target=new T.WebGLRenderTarget(4,4,{type:renderer.extensions.has('EXT_color_buffer_float')?T.HalfFloatType:T.UnsignedByteType,
    depthTexture:new T.DepthTexture(4,4,T.UnsignedIntType)})
  const ctx=renderer.getContext()
  const counts=format=>Array.from(ctx.getInternalformatParameter(ctx.RENDERBUFFER,format,ctx.SAMPLES)||[])
  const depthSamples=counts(ctx.DEPTH_COMPONENT24)
  const supported=counts(target.texture.type===T.HalfFloatType?ctx.RGBA16F:ctx.RGBA8)
    .filter(n=>n>=2&&n<=4&&depthSamples.includes(n))
  let msaa=Math.max(0,...supported)
  const fastSamples=supported.includes(2)?2:0
  const checkedSamples=new Set()
  // The canvas blit is a full-screen quad. Coverage belongs on the offscreen
  // geometry target, with its own matching, resolvable depth attachment.
  function sizeTarget(w,h,samples){
    if(target.samples===samples&&target.width===w&&target.height===h)return
    if(target.samples!==samples){target.dispose();target.samples=samples}
    target.setSize(w,h)
    if(!samples)return
    renderer.setRenderTarget(target)
    const ready=ctx.checkFramebufferStatus(ctx.FRAMEBUFFER)===ctx.FRAMEBUFFER_COMPLETE
    renderer.setRenderTarget(null)
    if(!ready){
      target.dispose()
      target.samples=msaa=0
    }
  }
  const u={colorBuffer:{value:target.texture},zBuffer:{value:target.depthTexture},texel:{value:new T.Vector2()},edgeBlend:{value:1},
    clipToCar:{value:new T.Matrix4()},focusUV:{value:new T.Vector2(.5,.5)},phase:{value:0},nitroMix:{value:0},distortion:{value:0},blurTaps:{value:5},
    gain:{value:1},shutter:{value:0},quality:{value:1},impact:{value:0},rain:{value:0},clock:{value:0},cover:{value:0}}
  const pass=new T.Scene(),ortho=new T.OrthographicCamera(-1,1,1,-1,0,2)
  const lens=createLens(target,ortho)
  u.lensMap={value:lens.texture}
  const quad=new T.Mesh(new T.PlaneGeometry(2,2),new T.ShaderMaterial({uniforms:u,fragmentShader,
    vertexShader:'varying vec2 coord;void main(){coord=uv;gl_Position=vec4(position.xy,0.,1.);}',depthTest:false,depthWrite:false}))
  quad.frustumCulled=false;pass.add(quad)
  const speedLens=createSpeedLens(cam,u)
  function renderView(){
    if(surface)surface.multisample.value=target.samples>0?1:0
    renderer.setRenderTarget(target)
    renderer.render(scene,cam)
    if(u.quality.value>.5)lens.draw(renderer,cam)
    renderer.setRenderTarget(null)
    renderer.render(pass,ortho)
  }
  function checkResolve(){
    // Some Android drivers advertise an HDR sample count and report a
    // complete framebuffer, but silently resolve it to black. Check the
    // actual final image once per sample count, never in the driving loop.
    if(!mobileBuild||!target.samples||checkedSamples.has(target.samples))return
    checkedSamples.add(target.samples)
    const width=Math.min(32,ctx.drawingBufferWidth)
    const pixels=new Uint8Array(width*4)
    ctx.readPixels((ctx.drawingBufferWidth-width)>>1,ctx.drawingBufferHeight>>1,
      width,1,ctx.RGBA,ctx.UNSIGNED_BYTE,pixels)
    for(let i=0;i<pixels.length;i+=4){
      if(pixels[i]+pixels[i+1]+pixels[i+2]>15)return
    }
    msaa=0
    sizeTarget(target.width,target.height,0)
    u.edgeBlend.value=1
    renderView()
  }
  let prevS=0,reset=true
  function resize(scale=1,quality='Auto'){
    const ultra=quality==='Ultra',eco=quality==='Eco',high=quality==='High'
    const maxWidth=mobileBuild?(ultra?1920:high?1600:eco?1152:1440):2160
    const maxHeight=mobileBuild?maxWidth*9/16:1400
    const ratio=Math.min(mobileBuild?2.5:1.5,devicePixelRatio,maxWidth/innerWidth,maxHeight/innerHeight)
    const w=Math.max(2,Math.round(innerWidth*ratio*scale)),h=Math.max(2,Math.round(innerHeight*ratio*scale))
    reflectionDetail=eco||scale<.76?0:ultra||(!mobileBuild&&!high&&scale>=.98)?2:1
    const side=(mobileBuild?[96,192,256]:[160,quality==='Auto'?(scale<=.76?208:256):352,480])[reflectionDetail]
    if(env.width!==side){env.setSize(side,side);probeT=-1}
    // On sustained overload keep the edge filter and live reflections but
    // avoid a multisample HDR resolve and full-screen lens pass on top.
    const constrained=quality==='Auto'&&scale<.76
    const samples=!msaa||eco||constrained||(quality==='Auto'&&scale<=.84)||(mobileBuild&&scale<.79)?0:ultra||!mobileBuild&&scale>=.95?msaa:fastSamples
    sizeTarget(w,h,samples)
    u.edgeBlend.value=target.samples ? .55 : 1
    u.texel.value.set(1/w,1/h)
    lens.resize(w,h,quality==='Auto'&&scale<.95?(scale<=.76?3:2.65):2)
    const ratioM=mobileBuild?[.24,.35,.46][reflectionDetail]:(eco||constrained)?.255:ultra?.59:.46
    mirror.setSize(Math.max(2,Math.ceil(w*ratioM)),Math.max(2,Math.ceil(h*ratioM)))
    // Dynamic scaling changes sample counts, never the car's speed or lens.
    if(cam.aspect!==innerWidth/innerHeight)reset=true
    cam.aspect=innerWidth/innerHeight
    cam.updateProjectionMatrix()
    const outW=Math.round(innerWidth*ratio),outH=Math.round(innerHeight*ratio)
    if(canvas.width!==outW||canvas.height!==outH)renderer.setSize(outW,outH,false)
    u.quality.value=(mobileBuild?high||ultra:!eco&&!constrained)?1:0
    u.blurTaps.value=mobileBuild?(eco||constrained?3:5):(eco||constrained?5:quality==='Auto'&&scale<=.84?(scale<=.76?7:8):ultra?16:12)
  }
  const mount=createCameraMount(cam)
  function draw(p,car,dt,settings,home,rear=false,orbit=0,cars=[],alpha=1){
    mount(p,dt,settings,home,rear,orbit,cars,alpha)
    car.root.position.set(p.x,0,0)
    car.root.rotation.y=-Math.atan(slope(p.s))-p.yaw
    car.root.updateMatrixWorld()
    u.clipToCar.value.copy(car.root.matrixWorld).invert().multiply(cam.matrixWorld).multiply(cam.projectionMatrixInverse)
    speedLens(p,dt,settings.blur,reset||home||Math.abs(p.s-prevS)>18)
    u.gain.value=settings.exposure*(1+(p.flash||0)*(1-(p.cover||0)))
    u.rain.value=p.rain||0;u.clock.value=p.time;u.cover.value=p.cover||0
    u.impact.value=p.impact
    prevS=p.s;reset=false
    renderer.info.reset()
    if(surface&&car.localSky){
      const freq=(mobileBuild?[8,15,22]:[15,env.width<=208?24:30,60])[reflectionDetail]
      // Don't let high speed override the low tier's update budget. Still
      // refresh immediately on teleports, restarts or a weather change.
      const maxTravel=reflectionDetail===0?18:mobileBuild?8:3.4
      if(home||probeT<0||p.time<probeT||p.time-probeT>=1/freq||Math.abs(p.s-probeS)>maxTravel||surface.rain.value!==probeRain||surface.cloud.value!==probeCloud){
        const traffic=scene.userData.trafficReflection
        if(traffic)traffic.value=null
        surface.capture.value=1
        cube.position.set(p.x,probeHeight,0)
        cube.update(renderer,scene)
        surface.capture.value=0
        probeT=p.time;probeS=p.s;probeRain=surface.rain.value;probeCloud=surface.cloud.value
        car.localSky.value=env.texture
        if(traffic)traffic.value=env.texture
      }
    }
    if(p.rain>.01&&surface){
      reflected.position.copy(cam.position);reflected.position.y*=-1
      reflected.up.set(0,1,0).applyQuaternion(cam.quaternion);reflected.up.y*=-1
      cam.getWorldDirection(aim);aim.y*=-1
      reflected.lookAt(aim.add(reflected.position))
      reflected.projectionMatrix.copy(cam.projectionMatrix)
      reflected.projectionMatrixInverse.copy(cam.projectionMatrixInverse)
      surface.reflectionMap.value=null
      surface.mirroring.value=1
      // Road water already blurs the car. Skip the secondary shell bounce here.
      car.reflection?.update(0,cube.position)
      renderer.setRenderTarget(mirror)
      renderer.render(scene,reflected)
      surface.mirroring.value=0
      surface.frameSize.value.set(target.width,target.height)
      surface.reflectionMap.value=mirror.texture
    }
    car.reflection?.update(settings.rays===false?0:reflectionDetail,cube.position)
    renderView()
    checkResolve()
  }
  const gl=renderer.getContext(),gpu=gl.getExtension('WEBGL_debug_renderer_info')
  return {renderer,post:u,cam,scene,draw,resize,target,connectSurface(uniforms){surface=uniforms},cut(){reset=true},gpu:gpu?gl.getParameter(gpu.UNMASKED_RENDERER_WEBGL):'WebGL 2'}
}
