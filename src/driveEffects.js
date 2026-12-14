import * as T from 'three'
import {clamp,road,slope} from './drive.js'

// Volumes fixed to KATANA Fixed_titanium lip centres, rendered in a single draw.
// Integrate density through each jet from the current eye, including side views.
function createExhaust(body){
  const geometry=new T.InstancedBufferGeometry().copy(new T.BoxGeometry(.192,.205,.87).translate(0,.01,.435))
  geometry.instanceCount=2
  geometry.setAttribute('pipe',new T.InstancedBufferAttribute(new Float32Array([
     -.269255,.506229,2.062,0,
      .271447,.506229,2.062,1
  ]),4))
  const uniforms={power:{value:0},clock:{value:0},nitrous:{value:0}}
  const jets=new T.Mesh(geometry,new T.ShaderMaterial({
    uniforms,depthWrite:false,transparent:true,blending:T.AdditiveBlending,
    vertexShader:`
      attribute vec4 pipe;
      varying vec3 entry,eye;
      varying float index;
      void main(){
        entry=position;
        index=pipe.w;
        eye=(inverse(modelMatrix)*vec4(cameraPosition,1.)).xyz-pipe.xyz;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position+pipe.xyz,1.);
      }`,
    fragmentShader:`
      varying vec3 entry,eye;
      varying float index;
      uniform float clock,power,nitrous;
      void main(){
        float phase=index*9.21+clock*33.;
        float powerNow=power*(.87+.09*sin(phase)+.04*sin(phase*2.87));
        float extent=.07+mix(.54,.78,nitrous)*powerNow;
        vec3 ray=normalize(entry-eye);
        vec3 bound=mix(vec3(-.096,-.0925,0.),vec3(.096,.1125,.87),step(vec3(.0),ray));
        vec3 t=(bound-entry)/(ray+vec3(.0000001));
        float stride=max(0.,min(t.x,min(t.y,t.z)))/14.;
        vec3 energy=vec3(.0);
        for(int i=0;i<14;i++){
          vec3 p=entry+ray*stride*(float(i)+.5);
          float u=p.z/extent;
          if(u>=1.)continue;
          float angle=phase-24.*p.z;
          vec2 path=vec2(.013*sin(angle)+.009*cos(1.84*angle),.014*cos(angle*.8)+.024*u)*u;
          path.y+=p.z*.01408;
          vec2 q=p.xy-path;
          float turbulence=sin(angle*2.3+q.x*93.)*cos(q.y*87.+angle);
          float radius=(.041+.009*sin(12.6*u)+u*.014*turbulence)*(1.-.76*u*u);
          float r=length(q)/max(.003,radius);
          float core=1.-smoothstep(.13,.96,r);
          float edge=1.-smoothstep(.56,1.65,r);
          float stage=smoothstep(.04,.76,u);
          vec3 amber=mix(vec3(4.,.87,.066),vec3(3.,.14,.009),stage);
          vec3 cyan=mix(vec3(.055,1.15,4.8),vec3(.18,.165,2.75),stage);
          vec3 base=mix(amber,cyan,nitrous);
          vec3 white=mix(vec3(4.5,3.12,1.12),vec3(2.62,3.35,4.3),nitrous);
          energy+=(base*edge+white*core*(1.-u))*
             (.86+.19*turbulence)*(1.-smoothstep(.45,.99,u))*stride;
        }
        gl_FragColor=vec4(energy*(7.5+4.*powerNow)*smoothstep(.0,.19,powerNow),1.);
      }`
  }))
  jets.name='KATANA twin exhaust'
  jets.frustumCulled=false
  jets.visible=false
  jets.renderOrder=3
  body.add(jets)
  return (power,time,nitrous=0)=>{
    uniforms.nitrous.value=nitrous
    jets.visible=power>.01
    uniforms.power.value=power
    uniforms.clock.value=time
  }
}

// Seamless, deterministic turbulence for the soft borders of the tyre smoke.
function turbulence(){
  const size=128,values=new Float32Array(size*size)
  let seed=61713,weight=.48
  const ease=t=>t*t*(3-2*t)
  for(let n=4;n<=64;n*=2){
    const grid=Float32Array.from({length:n*n},()=>((seed=Math.imul(seed,1664525)+1013904223)>>>0)/4294967296)
    const at=(x,y)=>grid[(y%n)*n+x%n]
    for(let i=0;i<values.length;i++){
      const u=(i%size)*n/size,v=Math.floor(i/size)*n/size
      const x=Math.floor(u),y=Math.floor(v),dx=ease(u-x),dy=ease(v-y)
      const a=at(x,y)*(1-dx)+at(x+1,y)*dx
      const b=at(x,y+1)*(1-dx)+at(x+1,y+1)*dx
      values[i]+=weight*(a*(1-dy)+b*dy)
    }
    weight*=.55
  }
  const data=Uint8Array.from(values,v=>Math.min(255,255*v))
  const texture=new T.DataTexture(data,size,size,T.RedFormat)
  texture.wrapS=texture.wrapT=T.RepeatWrapping
  texture.generateMipmaps=true
  texture.magFilter=T.LinearFilter
  texture.minFilter=T.LinearMipmapLinearFilter
  texture.needsUpdate=true
  return texture
}

// Both rear tyres use one ring buffer. Each wisp stays at its contact
// patch in the road frame while the camera and car advance past it.
function createSmoke(scene){
  const budget=128
  const geometry=new T.InstancedBufferGeometry().copy(new T.PlaneGeometry(2,2))
  const patches=new T.InstancedBufferAttribute(new Float32Array(budget*4),4).setUsage(T.DynamicDrawUsage)
  geometry.setAttribute('patchData',patches)
  geometry.instanceCount=budget
  const uniforms={noiseTex:{value:turbulence()},clock:{value:0}}
  const mesh=new T.Mesh(geometry,new T.ShaderMaterial({
    uniforms,transparent:true,depthWrite:false,
    vertexShader:`
      attribute vec4 patchData;
      uniform float clock;
      varying vec2 disk,noiseUv;
      varying float opacity,clearance;
      void main(){
        float age=clock-patchData.z;
        if(patchData.w<=0.||age>=1.){
          gl_Position=vec4(2.,2.,2.,1.);
          return;
        }
        float seed=float(gl_InstanceID);
        float side=mod(seed,2.)*2.-1.;
        float growth=sqrt(age);
        float radius=.186+.81*growth;
        vec3 center=vec3(patchData.x,.10+.65*age,patchData.y);
        center.x+=growth*(.47*side+.27*sin(5.97*seed));
        vec4 view=modelViewMatrix*vec4(center,1.);
        vec2 offset=position.xy*radius*vec2(1.,.84);
        view.xy+=offset;
        // Fade to the road before depth testing clips the billboards.
        clearance=center.y+dot(viewMatrix[1].xy,offset);
        gl_Position=projectionMatrix*view;
        disk=position.xy;
        noiseUv=.41*disk+vec2(.634*seed,.289*seed-.33*age);
        opacity=patchData.w*(1.-smoothstep(.02,1.,age))*smoothstep(.58,1.58,-view.z);
      }`,
    fragmentShader:`
      varying vec2 disk,noiseUv;
      varying float opacity,clearance;
      uniform sampler2D noiseTex;
      void main(){
        float n=texture2D(noiseTex,noiseUv).r;
        float falloff=1.-smoothstep(.02,1.,dot(disk,disk));
        float density=smoothstep(.28,.77,n)*falloff*smoothstep(.0,.135,clearance);
        gl_FragColor=vec4(.61,.65,.71,density*opacity*.43);
      }`
  }))
  mesh.name='Drift tyre smoke'
  mesh.layers.set(1)
  mesh.frustumCulled=false
  mesh.renderOrder=4
  scene.add(mesh)

  let slot,origin,lastTime,lastS,lastX,lastAngle
  function reset(){
    mesh.visible=false
    slot=0
    patches.array.fill(0)
    lastTime=undefined
  }
  function update(p,quality,angle){
    const distance=p.s-lastS,dt=p.time-lastTime
    if(dt<0||distance<-.1||distance>18||dt>=1)reset()
    const rain=(p.rain||0)*(1-.89*(p.cover||0))
    const strength=clamp(Math.max(p.drift,.58*p.hand))*clamp((p.speed-2)/8)*clamp(1-2.3*rain)
    if(strength>.01&&(lastTime===undefined||distance>=(quality==='Eco'?.48:.32))){
      const x=road(p.s)+p.x
      const continuous=dt<.18&&distance<8&&Math.abs(x-lastX)<3
      const steps=continuous?Math.min(quality==='Eco'?3:5,Math.ceil(distance/.32)):1
      if(!mesh.visible)origin=p.s
      if(p.s-origin>512){
        origin+=512
        for(let i=0;i<budget;i++)patches.setY(i,patches.getY(i)+512)
      }
      for(let i=0;i<steps;i++){
        const t=i/steps
        const yaw=i?angle+(lastAngle-angle)*t:angle
        const sin=Math.sin(yaw),cos=Math.cos(yaw)
        const cx=x+(i?(lastX-x)*t:0)-1.275*sin
        const cz=origin-p.s+(i?distance*t:0)+1.275*cos
        const birth=i?p.time-dt*t:p.time
        for(let side=-1;side<=1;side+=2){
          patches.setXYZW(slot,cx+side*.867*cos,cz+side*.867*sin,birth,strength)
          slot=(slot+1)%budget
        }
      }
      lastTime=p.time;lastS=p.s;lastX=x;lastAngle=angle
      mesh.visible=patches.needsUpdate=true
    }
    if(!mesh.visible)return
    mesh.position.set(-road(p.s),0,p.s-origin)
    uniforms.clock.value=p.time
  }
  reset()
  return {update,reset}
}

export function createDriveEffects(scene,car,world){
  const jets=createExhaust(car.body)
  const smoke=createSmoke(scene)
  const {jetAxis,jetGlow}=world.mat.uniforms
  let lastGear=0,openThrottle=false,flash=0,duration=.19,lastTime=0
  function update(p,quality){
    const angle=Math.atan(slope(p.s))+p.yaw
    if(p.time<lastTime)reset()
    const power=clamp(p.boost||0)
    const elapsed=p.time-lastTime
    flash=Math.max(0,flash-elapsed/duration)
    // A short afterfire on the upward torque cut, or on a high-rev lift.
    if(lastGear>0&&p.gear===lastGear+1&&p.speed>10&&p.throttle>.25){
      duration=.195;flash=1
    }else if(openThrottle&&p.throttle<.3&&p.rpm>5100&&p.speed>13){
      duration=.175;flash=.73
    }
    if(p.throttle>.81)openThrottle=true
    if(p.throttle<.3)openThrottle=false
    lastGear=p.gear;lastTime=p.time
    const burst=flash*(1.18-.18*flash)
    jets(Math.max(power,burst),p.time,clamp(power*2.3))
    jetAxis.value.set(-Math.sin(angle),Math.cos(angle))
    jetGlow.value=power*(.86+.14*Math.sin(p.time*33))
    smoke.update(p,quality,angle)
  }
  function reset(){
    lastGear=lastTime=flash=0;openThrottle=false
    smoke.reset()
    jets(0,0)
    jetGlow.value=0
  }
  return {update,reset}
}


