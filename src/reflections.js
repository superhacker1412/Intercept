import * as T from 'three'

// The ray starts at the shaded fragment. Geometry is in the moving Shell
// frame. A closest-hit traversal is shared by glass, trim, mirrors and paint.
const traceShader=`
uniform sampler2D shellBVH;
uniform mat4 shellFromWorld;
uniform vec3 probePosition;
uniform int traceLevel;
vec4 readNode(int offset) {
  return texelFetch(shellBVH,ivec2(offset & 1023,offset >> 10),0);
}
bool coachHit(vec3 origin,vec3 direction,out vec3 response,out float closest,out float confidence) {
  vec3 o=(shellFromWorld*vec4(origin,1.)).xyz;
  vec3 d=mat3(shellFromWorld)*direction;
  vec3 invD=mix(vec3(1.),vec3(-1.),lessThan(d,vec3(0.)))/max(abs(d),vec3(.000001));
  int node=0;
  int end=int(readNode(0).w);
  closest=4.75;
  int surface=-1;
  int visits=0;
  vec3 n=vec3(0.,1.,0.);
  for(int k=0;k<128;k++){
    if(node>=end)break;
    visits=k+1;
    vec4 boundsA=readNode(node),boundsB=readNode(node+1);
    vec3 a=(boundsA.xyz-o)*invD, b=(boundsB.xyz-o)*invD;
    vec3 nearT=min(a,b),farT=max(a,b);
    float entry=max(max(nearT.x,nearT.y),max(.008,nearT.z));
    float leave=min(min(farT.x,farT.y),min(closest,farT.z));
    if(entry>leave){node=int(boundsA.w);continue;}
    node+=2;
    for(int j=0;j<4;j++){
      if(j>=int(boundsB.w))break;
      vec4 v=readNode(node);
      vec3 edge1=readNode(node+1).xyz,edge2=readNode(node+2).xyz;
      node+=3;
      vec3 p=cross(d,edge2);
      float det=dot(edge1,p);
      if(abs(det)<.00000001)continue;
      vec3 s=o-v.xyz;
      float u=dot(s,p)/det;
      if(u<0.||u>1.)continue;
      vec3 q=cross(s,edge1);
      float bary=dot(d,q)/det;
      if(bary<0.||bary+u>1.)continue;
      float t=dot(edge2,q)/det;
      if(t>.008&&t<closest){
        closest=t;
        surface=int(v.w);
        n=cross(edge1,edge2)*sign(det);
      }
    }
  }
  // A partial traversal cannot tell us which triangle is nearest. Ease into
  // the live depth probe at the ray budget boundary, especially at grazing angles.
  if(surface<0||node<end)return false;
  confidence=1.-smoothstep(94.,128.,float(visits));
  vec3 normalWorld=normalize(transpose(mat3(shellFromWorld))*n);
  float skylight=.18+.66*max(0.,normalWorld.y)+.16*max(0.,normalWorld.z);
  vec3 shade=surface==4?vec3(.059,.064,.081):surface==7||surface==8?vec3(.096,.098,.099):
    surface==15||surface==19?vec3(.55,.004,.003):vec3(.015,.018,.022);
  if(surface==17)shade=vec3(.15,.164,.176);
  response=shade*skylight;
  return true;
}
// A radial depth field supplies object distance for the moving street. Refine
// the intersection with the actual view ray, rejecting disocclusions at silhouettes.
vec3 roadRay(vec3 direction,float lod,vec3 viewPoint,vec3 viewNormal){
  vec4 base=textureLod(uRoadSky,direction,lod);
  // Very wide reflection cones already integrate a large part of the street.
  // Fade to the filtered probe before skipping the narrow-ray traversal.
  if(traceLevel==0||lod>=3.25)return base.rgb;
  vec3 wn=transpose(mat3(viewMatrix))*viewNormal;
  vec3 origin=cameraPosition-transpose(mat3(viewMatrix))*viewPoint+wn*.0035;
  vec3 offset=origin-probePosition;
  vec3 dir=direction;
  float confidence=0.;
  float eyeDistance=1.e4;
  vec3 bestRay=direction;
  float depth=base.a;
  if(direction.y<-.03){
    float ground=-origin.y/direction.y;
    if(ground>0.&&ground<18.){
      dir=normalize(offset+ground*direction);
      depth=textureLod(uRoadSky,dir,0.).a;
    }
  }
  for(int i=0;i<4;i++){
    float r=15.*depth/max(.0001,1.-depth);
    if(r>180.)break;
    float t=max(.15,dot(dir*r-offset,direction));
    vec3 q=offset+direction*t;
    dir=normalize(q);
    vec4 hit=textureLod(uRoadSky,dir,0.);
    depth=hit.a;
    float radial=15.*depth/max(.0001,1.-depth);
    float error=abs(radial-length(q))/max(1.,radial);
    float score=1.-smoothstep(.012,.24,error);
    if(score>confidence){
      bestRay=dir;
      confidence=score;
      eyeDistance=t;
    }
    if(score>.995)break;
  }
  vec3 result=base.rgb;
  if(confidence>0.){
    // Fetch filtered radiance once, after the closest depth match is known.
    result=mix(result,textureLod(uRoadSky,bestRay,lod).rgb,confidence*(1.-smoothstep(2.4,3.25,lod)));
  }
  if(traceLevel>1&&lod<2.){
    vec3 bounced;float path,weight;
    if(coachHit(origin,direction,bounced,path,weight)&&path<eyeDistance){
      float v=smoothstep(.009,.034,path);
      float coneWeight=1.-smoothstep(1.12,2.,lod);
      result=mix(result,bounced*(.45+.55*min(1.,result.g*2.)),v*.88*weight*coneWeight);
    }
  }
  return result;
}
`

async function bytes(file){
  const response=await fetch(new URL('../assets/player/'+file,import.meta.url))
  if(!response.ok)throw Error(file+' '+response.status)
  return response.arrayBuffer()
}
export async function prepareReflections(car,scene,world) {
  const bin=await bytes('shell.bvh')
  const data=new Float32Array(bin)
  if(data.length%4096||data[3]>data.length/4)throw Error('Invalid shell BVH')
  const tex=new T.DataTexture(data,1024,data.length/4096,T.RGBAFormat,T.FloatType)
  tex.needsUpdate=true
  const shell=car.body
  const params={shellBVH:{value:tex},shellFromWorld:{value:new T.Matrix4()},probePosition:{value:new T.Vector3()},traceLevel:{value:2}}
  const visited=new Set()
  car.root.traverse(obj=>{
    if(!obj.isMesh||!obj.material.isMeshStandardMaterial||visited.has(obj.material))return
    const m=obj.material,prior=m.onBeforeCompile,cache=m.customProgramCacheKey()
    visited.add(m)
    m.customProgramCacheKey=()=>cache+'-trace-katana'
    m.onBeforeCompile=function(shader,renderer){
      prior.call(this,shader,renderer)
      if(!shader.uniforms.uRoadSky)return
      Object.assign(shader.uniforms,params)
      shader.fragmentShader=shader.fragmentShader
        .replace(/textureLod\(uRoadSky,incidence,([^)]+)\)\.rgb/g,'roadRay(incidence,$1,vViewPosition,normal)')
        .replace('uniform samplerCube uRoadSky;', 'uniform samplerCube uRoadSky;\n'+traceShader)
    }
  })
  // Traffic shares one shader per surface type. Encode ray distance only in
  // the probe pass, before MSAA, without interfering with glass transparency.
  const trafficMaterials=new Set()
  scene.traverse(obj=>{
    if(!obj.isInstancedMesh||!obj.material.isMeshStandardMaterial)return
    obj.layers.enable(2)
    const m=obj.material
    if(trafficMaterials.has(m))return
    trafficMaterials.add(m)
    const prior=m.onBeforeCompile
    m.onBeforeCompile=function(shader,renderer){
      prior.call(this,shader,renderer)
      shader.uniforms.probeMode=world.mat.uniforms.capture
      shader.fragmentShader='uniform float probeMode;\n'+shader.fragmentShader.replace('#include <dithering_fragment>',`
      #include <dithering_fragment>
      if(probeMode>.5)gl_FragColor.a=length(vViewPosition)/(length(vViewPosition)+15.);`)
    }
  })
  return {params,update(level,position){
    params.shellFromWorld.value.copy(shell.matrixWorld).invert()
    params.probePosition.value.copy(position)
    params.traceLevel.value=level
  }}
}


