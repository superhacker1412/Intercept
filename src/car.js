import * as THREE from 'three';

import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

// Adapted from Aventador SVJ KATANA by SDC PERFORMANCE × BLACKDEATH.
// Complete attribution and license in assets/player/CREDITS.txt.
const {clamp,smoothstep,lerp} = THREE.MathUtils;
const turn = Math.PI * 2;

function groundMask(root,name,w,l,z,color,opacity,additive,alpha) {
  const nx=128, ny=256;
  const bytes=new Uint8Array(nx*ny*4);
  for(let j=0;j<ny;j++) for(let i=0;i<nx;i++) {
    const x=((i+.5)/nx-.5)*w, depth=(.5-(j+.5)/ny)*l;
    const p=4*(j*nx+i);
    bytes[p]=bytes[p+1]=bytes[p+2]=255;
    bytes[p+3]=Math.round(clamp(alpha(x,depth),0,1)*255);
  }
  const tex=new THREE.DataTexture(bytes,nx,ny);
  tex.minFilter=THREE.LinearMipmapLinearFilter; tex.magFilter=THREE.LinearFilter;
  tex.generateMipmaps=true; tex.needsUpdate=true;
  const m=new THREE.MeshBasicMaterial({
    map:tex, transparent:true, depthWrite:false, color, opacity, toneMapped:false,
    blending:additive?THREE.AdditiveBlending:THREE.NormalBlending,
    polygonOffset:true, polygonOffsetFactor:-1, polygonOffsetUnits:-2
  });
  const patch=new THREE.Mesh(new THREE.PlaneGeometry(w,l),m);
  patch.name=name; patch.rotation.x=-Math.PI/2; patch.position.set(0,.011,z);
  patch.renderOrder=additive?2:1;
  root.add(patch);
  return patch;
}

function roadIllumination(root) {
  groundMask(root,'Contact',4.45,7.34,0,0x050508,.995,false,(x,z)=>{
    x=Math.abs(x);
    const dz=z+.08;
    const distance=Math.hypot(Math.max(x-.77,0),Math.max(Math.abs(dz)-2.02,0));
    const base=.61*Math.exp(-distance*distance*7.5)+.34*Math.exp(-distance*distance*2.6);
    const wheels = Math.exp(-((x-.849)**2*23+(z+1.297)**2*10))
                 + Math.exp(-((x-.867)**2*18+(z-1.275)**2*10));
    return base + .56*wheels;
  });
  const lamps=groundMask(root,'Low_Beam',12,24,-13.55,0xe8eeff,.061,true,(x,z)=>{
    const d=12-z;
    const width=.48+d*.132;
    const plume=(Math.abs(x)-(.74+d*.035))/width;
    return smoothstep(d,0,1.9)*(1-smoothstep(d,3,23.7))*Math.exp(-plume*plume)
      *(1-smoothstep(Math.abs(x),4.8,6));
  });
  const stop=groundMask(root,'Stop_Reflection',4,2.7,3.06,0xff220e,.0,true,(x,z)=>{
    return Math.exp(-((Math.abs(x)-.76)**2*6.3+(z+.49)**2*2.62)) * smoothstep(z,-1.35,-.72);
  });
  return {lamps,stop};
}

// In a curved panel one screen pixel can see many cubemap texels. Integrate
// that angular footprint with the finish width authored for the 384px probe.
// Derive the continuous ray, never face UVs, so a cube seam cannot blow up LOD.
const probeFilter=`
float streetLod(vec3 ray,float finishMip){
  vec3 dx=dFdx(ray),dy=dFdy(ray),a=abs(ray);
  float side=float(textureSize(uRoadSky,0).x);
  float texels=.5*side/max(a.x,max(a.y,a.z));
  float spread=max(dot(dx,dx),dot(dy,dy))*texels*texels;
  float finish=exp2(finishMip)*(side/384.);
  return .5*log2(max(1.,finish*finish+min(spread,256.)));
}
`;

function rainFinish(){
  const size=512, pixels=new Uint8Array(size*size*4);
  for(let i=0;i<pixels.length;i+=4)pixels[i]=pixels[i+1]=128;
  let seed=0x608c0001;
  function random(){seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296;}
  for(let drop=0;drop<1920;drop++){
    const x=random()*size, y=random()*size;
    const radius=.93+3.62*random()**2.8;
    const height=radius*(.85+random()*.39+(random()<.08?random()*2:0));
    const skew=(random()-.5)*.22;
    const reach=Math.ceil(Math.max(radius,height)*(1+Math.abs(skew))+1);
    for(let j=Math.floor(y)-reach;j<=y+reach;j++)for(let i=Math.floor(x)-reach;i<=x+reach;i++){
      const u=((i+.5-x)+skew*(j+.5-y))/radius;
      const v=(j+.5-y)/height;
      const d=u*u+v*v;
      if(d>=1) continue;
      const p=4*((j&(size-1))*size+(i&(size-1)));
      const cover=Math.min(1,(1-d)*radius*1.3);
      if(pixels[p+2]>cover*255)continue;
      const slope=cover*(.51+.44*d);
      pixels[p]=128+Math.round(u*127*slope);
      pixels[p+1]=128+Math.round(v*127*slope);
      pixels[p+2]=Math.round(cover*255);
      const glint=Math.max(0,1-6*((u+.19)**2+(v-.61)**2));
      pixels[p+3]=Math.round(255*glint*glint*cover);
    }
  }
  const tex=new THREE.DataTexture(pixels,size,size);
  tex.name='Hydrophobic clearcoat';
  tex.minFilter=THREE.LinearMipmapLinearFilter; tex.magFilter=THREE.LinearFilter;
  tex.generateMipmaps=true;tex.anisotropy=4;
  tex.wrapS=tex.wrapT=THREE.RepeatWrapping;tex.needsUpdate=true;
  return {uCarBeads:{value:tex},uCarRain:{value:0},uRoadSky:{value:null}};
}

// One car-space projection per surface keeps the film attached when steering or
// switching cameras. Oblique coordinates naturally elongate beads down the doors.
function addRainFinish(shader,film){
  Object.assign(shader.uniforms,film);
  const vary='varying vec3 vFilmX, vFilmY;\nvarying float vFacingSky;\n';
  shader.vertexShader=vary+shader.vertexShader.replace('vCoach=position;',`
    vCoach=position;
    vFilmX=normalMatrix*vec3(1.,.47,0.);
    vFilmY=normalMatrix*vec3(0.,-.63,1.);
    vFacingSky=max(0.,normal.y);
  `);
  shader.fragmentShader=vary+'uniform sampler2D uCarBeads;\nuniform samplerCube uRoadSky;\nuniform float uCarRain;\n'+probeFilter+shader.fragmentShader
    .replace('#include <clearcoat_normal_fragment_maps>',`
      #include <clearcoat_normal_fragment_maps>
      vec2 waterRim=vec2(0.);
      if(uCarRain>.0001){
        vec2 projection=(vCoach.xz+vCoach.y*vec2(.47,-.63))*1.59;
        projection+=.014*sin(projection.yx*5.19+.7);
        vec4 bead=texture2D(uCarBeads,projection);
        float filmAmount=uCarRain*(.38+.62*vFacingSky)*smoothstep(.03,.41,vCoach.y);
        vec2 slopeUV=(bead.rg-vec2(128./255.))*2.;
        vec3 tilt=vFilmX*slopeUV.x+vFilmY*slopeUV.y;
        tilt-=normal*dot(tilt,normal);
        normal=normalize(normal+tilt*(.76*filmAmount));
        #ifdef USE_CLEARCOAT
          clearcoatNormal=normal;
        #endif
        waterRim=bead.ba*filmAmount;
        roughnessFactor*=1.-.24*filmAmount;
        diffuseColor.rgb*=1.-.048*filmAmount;
      }
    `)
    .replace('#include <opaque_fragment>',`
      #ifdef USE_ENVMAP
        outgoingLight=outgoingLight*(1.-.15*waterRim.x)+vec3(.77,.83,.9)*waterRim.y*envMapIntensity;
      #endif
      #include <opaque_fragment>
    `);
}

// The local road probe carries distance in alpha. reflections.js extends the
// same shader with parallax correction and, at full detail, shell ray hits.
function finish(material,kind,film){
  const glossy=kind==='paint'||kind==='glass';
  const response=kind==='glass'?`
    float glaze=.34+.64*pow(fresnel,3.);
    outgoingLight=mix(outgoingLight*vec3(.23,.29,.38),sky*vec3(.82,.94,1.),glaze);
  `:kind==='paint'?`
    float clear=.072+.91*pow(fresnel,4.05);
    float top=smoothstep(.04,.92,vFacingSky);
    float coat=mix(clear,1.,.047+.123*top+.055*uCarRain);
    vec3 metal=totalDiffuse*vec3(.985,1.,1.02)+max(outgoingLight-totalDiffuse,vec3(0.))*.36;
    outgoingLight=mix(metal,sky*vec3(.83,.89,.95),coat);
  `:`
    float polish=.052+.19*pow(fresnel,3.);
    outgoingLight=mix(outgoingLight,sky*vec3(.42,.45,.49),polish);
  `;
  material.customProgramCacheKey=()=> 'katana-'+kind;
  material.onBeforeCompile=shader=>{
    shader.vertexShader='varying vec3 vCoach;\n'+shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\n vCoach=position;');
    shader.fragmentShader='varying vec3 vCoach;\n'+shader.fragmentShader.replace('#include <opaque_fragment>',`
      vec3 eye=normalize(vViewPosition);
      vec3 incidence=inverseTransformDirection(reflect(-eye,normal),viewMatrix);
      float streetMip=streetLod(incidence,${glossy?'.41': '1.85'}+.09*uCarRain);
      vec3 sky=textureLod(uRoadSky,incidence,streetMip).rgb;
      float fresnel=1.-clamp(dot(normal,eye),0.,1.);
      ${response}
      outgoingLight*=mix(.43,1.,smoothstep(.015,.4,vCoach.y));
      #include <opaque_fragment>`);
    addRainFinish(shader,film);
  };
}

function dress(root,film){
  const palette=Object.create(null);
  root.traverse(o=>{
    if(!o.isMesh)return;
    const key=o.material.name;
    if(!palette[key]){
      let m=o.material;
      if(m.map)m.map.anisotropy=4;
      if(key==='paint'||key==='glass'){
        m=new THREE.MeshPhysicalMaterial();
        THREE.MeshStandardMaterial.prototype.copy.call(m,o.material);
        m.clearcoat=1;m.clearcoatRoughness=.055;m.ior=1.51;
        if(key==='paint'){
          // Preserve the original wrap and UVs, including the satin black graphics.
          m.color.setScalar(.71);m.roughness=.276;m.metalness=.31;
        }else{
          // Exterior model. The smoked glazing must hide the empty cabin.
          m.roughness=.081;m.metalness=.12;
          m.color.setRGB(.027,.044,.055);
        }
        finish(m,key,film);
      }
      if(key==='carbon'){
        m.color.setScalar(.66);m.metalness=.29;m.roughness=.285;
        m.map.wrapS=m.map.wrapT=THREE.RepeatWrapping;
        finish(m,'metal',film);
      }
      if(key==='titanium'){m.color.setScalar(.11);m.metalness=.81;m.roughness=.22;finish(m,'metal',film)}
      if(key==='alloy'){m.color.setRGB(.091,.096,.108);m.metalness=.8}
      if(key==='steel'||key==='rim'){m.color.setRGB(.035,.038,.047);m.metalness=.68;m.roughness=.265}
      if(key==='aluminum'){m.color.setScalar(.48);m.roughness=.25;m.metalness=.87}
      if(key==='chromium'){m.color.setScalar(.19);m.roughness=.18;m.metalness=.94}
      if(key==='trim'){m.color.setRGB(.011,.013,.016);m.roughness=.54;m.metalness=.12}
      if(key==='rim'||key==='trim'||key==='steel'){m.envMapIntensity=.52}
      if(['tire','rim','trim','steel','caliper'].includes(key))m.side=THREE.DoubleSide;
      if(key==='tire'){m.roughness=.79;m.metalness=0;m.color.setRGB(.009,.0095,.011)}
      if(key==='lens'){m.transparent=true;m.opacity=.155;m.depthWrite=false;m.roughness=.08;m.metalness=.39}
      if(key==='mirror'){m.color.setScalar(.66);m.metalness=.92;m.roughness=.045;finish(m,'metal',film)}
      if(key==='accent'||key==='caliper'){m.color.setRGB(.06,.33,.083);m.roughness=.26;m.metalness=.27}
      if(key==='sidewall'){m.color.setScalar(.63);m.roughness=.74;m.metalness=0}
      if(key==='badge'){m.color.setRGB(.58,.34,.082);m.metalness=.85}
      if(key==='projector'||key==='reverse')m.emissive.setRGB(.77,.91,1);
      if(key==='signalL'||key==='signalR'){m.color.setRGB(.12,.027,.001);m.emissive.setRGB(1,.128,.001)}
      if(key==='rear'){m.color.setRGB(.24,.001,.0003);m.emissive.setRGB(1,.001,.0002)}
      palette[key]=m;
    }
    o.material=palette[key];
    o.castShadow=o.receiveShadow=!o.material.transparent;
    if(o.material.transparent)o.renderOrder=4;
  });
  return palette;
}

function setSignals(head,tail,lit,blink){
  if(blink)head.emissive.setRGB(1,.128,.001);
  else head.emissive.setRGB(.77,.91,1);
  head.emissiveIntensity=blink?6.8:lit?3.3:.022;
  tail.emissiveIntensity=blink?5.25:.009;
}

// KATANA was exported with camber and toe baked into the vertex positions.
// Spin about the axis fitted to both bead seats, through the wheel midplane.
function rigWheels(root,body){
  return ['FL','FR','RL','RR'].map((end,i)=>{
    const front=i<2;
    const pod=body.getObjectByName('Wheel'+end);
    const brake=body.getObjectByName('Brake'+end);
    const hub=new THREE.Group(),axle=new THREE.Group();
    hub.name='Hub_'+end;axle.name='Axle_'+end;
    const side=i%2?1:-1;
    const axis=new THREE.Vector3(1,side*.030371,side*.00039033).normalize();
    hub.position.set(side*(front?.84886:.86688),front?.29354384:.3174232,front?-1.2968172:1.2747081);
    root.add(hub);hub.add(axle,brake);axle.add(pod);
    pod.position.copy(hub.position).negate();
    brake.position.copy(pod.position);
    return {hub,axle,axis,spin:0,restY:hub.position.y,radius:front?.29255:.31465,front};
  });
}

// The exterior shell is open beneath the louvers. Recess the twin intake
// banks, bridge and heat shields in a single opaque draw below the cover.
function fitEngineBay(body){
  const unit=new THREE.BoxGeometry().toNonIndexed();
  const positions=[],colors=[];
  const point=new THREE.Vector3(),color=new THREE.Color();
  function part(x,y,z,w,h,d,hex,yaw=0){
    const cs=Math.cos(yaw),sn=Math.sin(yaw);
    color.set(hex);
    for(let i=0;i<unit.attributes.position.count;i++){
      point.fromBufferAttribute(unit.attributes.position,i);
      const px=x+point.x*w*cs+point.z*d*sn,pz=z+point.z*d*cs-point.x*w*sn;
      positions.push(px,y+point.y*h-.125*(pz-1.16),pz);
      colors.push(color.r,color.g,color.b);
    }
  }
  part(0,.674,.98,1.11,.042,1.014,0x090a0c);
  part(0,.717,.506,.995,.205,.073,0x0a0c0e);
  for(const side of [-1,1]){
    part(.275*side,.70,1.11,.316,.067,.82,0x282930);
    for(let n=0;n<6;n++)part(.25*side,.739,.81+n*.119,.24,.012,.036,0x5c6064);
    part(.47*side,.72,1.11,.063,.076,.92,0x1d2125);
    part(0,.766+side*.009,1.116,.038,.018,1.43,0x575e63,side*.821);
  }
  unit.dispose();
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  geometry.computeVertexNormals();
  const bank=new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({vertexColors:true,roughness:.43,metalness:.52,envMapIntensity:.29}));
  bank.name='Intake banks';
  body.add(bank);
}

function centerBrake(body){
  // Follow the arched centre LED housing along the underside of the wing.
  const vertices=[],indices=[];
  const half=[[0,.7408,2.1232],[.0817,.7402,2.1178],[.1548,.7396,2.1088],[.2126,.7391,2.0994],[.2596,.7386,2.0902]];
  for(let i=-4;i<=4;i++){
    const [x,y,z]=half[Math.abs(i)];
    const a=vertices.length/3;
    vertices.push(.0008+Math.sign(i)*x,y,z+.0014,.0008+Math.sign(i)*x,y+.0054,z+.0014);
    if(a)indices.push(a-2,a,a-1,a,a+1,a-1);
  }
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
  geometry.setIndex(indices);
  const strip=new THREE.Mesh(geometry,new THREE.MeshBasicMaterial());
  strip.name='Centre stop lamp';
  body.add(strip);
  return strip;
}

export async function createCar(){
  const url=new URL('../assets/player/katana.glb',import.meta.url);
  const {scene:body}=await new GLTFLoader().loadAsync(url.href);
  const root=new THREE.Group();root.name='Aventador SVJ KATANA';
  root.add(body);body.name='Shell';
  const film=rainFinish(),mat=dress(body,film);
  const {lamps,stop}=roadIllumination(root);
  const wheels=rigWheels(root,body);
  const shadow=root.getObjectByName('Contact');
  fitEngineBay(body);
  const strip=centerBrake(body);
  const wheelbase=wheels[2].hub.position.z-wheels[0].hub.position.z;
  let pitch=0,roll=0,pitchV=0,rollV=0,heave=0,heaveV=0,roadPhase=0;
  function update(dt,state) {
    const speed=state.speed||0, accel=state.accel||0, g=state.lateralAcc||0;
    const rain=clamp(state.rain||0,0,1);
    film.uCarRain.value=rain;
    mat.paint.clearcoatRoughness=.04-.012*rain;
    const brake=clamp(state.brake||0,0,1), steer=clamp(state.steer||0,-34*Math.PI/180,34*Math.PI/180);
    if(state.time===0){
      for(const w of wheels)w.spin=0;
      pitch=roll=pitchV=rollV=heave=heaveV=roadPhase=0;
    }
    const bend=Math.tan(steer)/wheelbase;
    const travel=speed*clamp(dt,0,.12);
    const rearRoll=1-smoothstep(state.hand||0,.06,.95);
    const motion=smoothstep(Math.abs(speed),.1,7);
    for(const w of wheels) {
      const factor=1-w.hub.position.x*bend;
      // Ackermann steering and individual rolling distances about one turn
      // centre. Calipers turn with the hub, only the axle rolls.
      const angle=w.front?lerp(steer,Math.atan2(wheelbase*bend,factor),.85):0;
      w.hub.rotation.y=-angle;
      const path=w.front?factor/Math.cos(angle):factor*rearRoll;
      w.spin=(w.spin-travel*path/w.radius)%turn;
      w.axle.quaternion.setFromAxisAngle(w.axis,w.spin);
    }
    // Integrate load transfer on sprung parts only. Hubs remain in contact.
    roadPhase=(roadPhase+speed*dt*.35)%(turn*100);
    const pitchCmd=clamp(accel*.00109,-.0088,.010);
    const rollCmd=clamp(g*.00145,-.019,.019);
    const heaveCmd=motion*.0014*(Math.sin(roadPhase)+.30*Math.sin(roadPhase*2));
    for(let t=Math.min(dt,.15);t>1e-7;t-=1/120) {
      const h=Math.min(t,1/120);
      pitchV+=((pitchCmd-pitch)*218-pitchV*19)*h;
      rollV+=((rollCmd-roll)*197-rollV*17.8)*h;
      heaveV+=((heaveCmd-heave)*780-heaveV*31)*h;
      pitch+=pitchV*h; roll+=rollV*h; heave+=heaveV*h;
    }
    const settle=smoothstep(Math.abs(speed),0,2.8);
    const pitchX=pitch*settle+(state.kickPitch||0)
    const rollZ=roll*settle+(state.kickRoll||0)
    body.rotation.set(pitchX,0,rollZ)
    const lowPoint=(pitchX>0?2.22:-2.26)*pitchX+.88*Math.abs(rollZ)-.023
    body.position.y=Math.max(lowPoint,heave*settle-.0015*motion+(state.lift||0))
    for(const w of wheels){
      const hub=w.hub.position
      const rise=body.position.y+hub.x*Math.sin(rollZ)-hub.z*Math.sin(pitchX)
      hub.y=w.restY+Math.max(0,rise-.09)
    }
    shadow.material.opacity=.995-clamp((state.lift||0)*2,0,.42)

    const lit=state.lights!==false;
    const pedal=smoothstep(Math.max(brake,.43*(state.hand||0)),.005,.32);
    const pulse=state.time%.8<.4;
    const signal=state.indicator;
    setSignals(mat.headL,mat.signalL,lit,pulse&&(signal===-1||signal===2));
    setSignals(mat.headR,mat.signalR,lit,pulse&&(signal===1||signal===2));
    mat.projector.emissiveIntensity=lit?2.4:.008;
    mat.reverse.emissiveIntensity=state.gear===-1?4.6:0;
    mat.rear.emissiveIntensity=(lit?1.45:.079)+pedal*3.45;
    lamps.visible=lit;
    strip.visible=stop.visible=pedal>.015;
    strip.material.color.setRGB(6.2*pedal,.009*pedal,.001*pedal);
    stop.material.opacity=pedal*lerp(.065,.18,brake);
  }
  update(0,{lights:true,time:0});
  return {root,update,body,wheels,localSky:film.uRoadSky,deployment:0};
}









