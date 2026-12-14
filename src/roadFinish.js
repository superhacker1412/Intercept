// Inlined into the road branch of the opaque material. st is in metres along
// the streamed road, so all wear stays fixed when the camera changes direction.
export const roadFinish=`
    vec2 p=st;
    float x=p.x,s=p.y,ax=abs(x);
    vec2 footprint=max(fwidth(p),vec2(.003,.005));
    float w=1.14*footprint.x;
    float aa=1.08*footprint.y;
    float detail=1.-smoothstep(18.,64.,dist);
    float grit=1.-smoothstep(.012,.112,footprint.y);

    // The aggregate sheet is 1536 px across. Its individual texels double as
    // bilinearly filtered noise for larger, irregular areas of resurfacing.
    vec2 roadUV=vec2(x*.38,s*.094);
    float broad=textureLod(aggregate,mat2(.8,.6,-.6,.8)*roadUV/1536.,0.).r-.51;
    float streak=texture2D(aggregate,vec2(5.7*x+.043*s,.49*s-.6*x)/1536.).r-.51;
    vec3 grain=texture2D(tarmac,p/5.36).rgb-vec3(.349,.313,.276);
    float stone=texture2D(tarmac,vec2(s+.28*x,x-.28*s)/16.83).r-.349;
    float chips=texture2D(aggregate,p/17.13).r-.508;
    float pits=texture2D(aggregate,vec2(s+.31*x,x-.31*s)/8.51).r-.508;

    // Keep paint straight while the polished tracks drift slightly within each lane.
    float laneX=mod(x+1.85,3.7)-1.85;
    float tire=abs(abs(laneX+.25*broad+.042*streak)-1.85);
    float track=(tire-.995)*3.16;
    float wheel=exp(-track*track)*(1.-smoothstep(7.47,7.83,ax));
    float gutter=smoothstep(7.69,9.19,ax);
    vec3 asphalt=vec3(.484,.459,.431)+.72*grain+.38*stone;
    asphalt+=.057*broad+.053*streak+(.226*chips+.129*pits)*detail;
    asphalt*=1.-.028*tire-wheel*(.091+.16*broad+.075*streak);
    asphalt*=1.-.077*smoothstep(5.36,9.16,ax)-gutter*(.317-.24*streak);

    // Tar repairs along the paving joint and a recessed drain at the wall.
    float joint=ax-3.92+.099*broad+.046*streak+.056*stone+.009*chips;
    float seal=smoothstep(.045,.237,broad+.62*streak+.45*stone);
    float seamWidth=.009+.038*seal;
    float tar=stripe(joint,seamWidth,w);
    float drain=stripe(ax-8.91,.023,w);
    asphalt*=1.-tar*(.159+.184*seal)-.26*drain;
    asphalt*=1.-.37*smoothstep(8.89,9.22,ax);

    // Filter each stripe by its projected coverage down to subpixel widths.
    float nick=grit*(.019*chips+.011*pits+.049*stone);
    float tunnel=max(stripe(s-292.,188.,aa),stripe(s-3916.,156.,aa));
    float red=max(max(stripe(s-1380.,290.,aa),stripe(s-3130.,164.,aa)),stripe(s-5130.,255.,aa));
    red=max(red,stripe(s-84.,19.,aa)*.55);
    asphalt*=mix(vec3(.94,.98,1.02),vec3(1.12,.651,.701),red);
    float grooves=stripe(mod(x,.122)-.061,.014,w);
    asphalt*=1.+tunnel*(.089-.432*grooves);
    float side=stripe(ax-7.7,.087+nick,w);
    float dash=stripe(ax-3.7,.075+nick,w)*dashCoverage(s,2.4+nick,aa);
    float chevron=stripe(mod(s-.51*abs(abs(x)-3.75),14.)-7.,.26,aa);
    chevron*=stripe(s-568.,54.,aa)*stripe(ax-3.75,3.05,w);
    float zebra=max(max(stripe(s-1055.,2.61,aa),stripe(s-2481.,2.61,aa)),stripe(s-5024.,2.61,aa));
    zebra*=stripe(mod(x+.45,.9)-.45,.236,w)*stripe(ax-3.9,3.72,w);
    float amber=stripe(ax-.177,.093+nick,w);
    float paint=max(max(dash*.64,max(chevron,zebra)),max(amber,side)*.97);
    float studs=stripe(ax-.38,.038,w)*stripe(mod(s+1.5,6.)-3.,.086,aa);
    float grate=stripe(mod(s,16.)-8.,.35,aa)*stripe(ax-8.16,.16,w);
    asphalt*=1.-grate*(.48+.25*step(.5,fract(s*17.))*grit);
    float scuff=smoothstep(.11,.32,-chips-.38*pits-1.38*stone);
    float opacity=clamp(.85+.18*broad+.165*streak+.49*grain.r-.38*scuff,.19,.97);
    vec3 enamel=mix(vec3(.93,.914,.88),vec3(1.,.71,.369),step(.0001,amber));
    rgb=mix(asphalt,enamel+.17*chips+.074*pits,paint*opacity)+vec3(.67,.51,.19)*studs;
    vec2 coords=vec2(x+.81*broad,s+.73*stone)/vec2(36.,96.)+.5;
    float shadow=texture2D(shadowMap2D,coords,1.4).a;
    float soft=texture2D(shadowMap2D,coords,4.7).a;
    float breakUp=texture2D(shadowMap2D,coords*1.47+.17,2.8).a;
    float pool=clamp(.54+.31*sin(.143*s+.53*x)+.27*sin(.42*s-.24*x),0.,1.);
    float leaf=texture2D(shadowMap2D,coords*2.77-.13,.63).a;
    float sun=(1.-shadow)*(.32+.68*pool)*(1.-.83*breakUp);
    sun*=1.-.47*leaf;
    vec3 bounce=mix(vec3(.65,.691,.777),vec3(1.21,1.122,.92),.69*pool+.31*(1.-soft));
    bounce*=1.-(.17*shadow+.084*breakUp+.06*leaf);
    vec3 sunlight=mix(bounce,vec3(1.934,1.751,1.385),sun);
    rgb*=mix(sunlight,vec3(.856,.881,.901)*(.91+.09*pool),cloud);
    float cosV=clamp(abs(cameraPosition.y-pos.y)/max(.01,dist),0.,1.);
    float grazing=pow(1.-cosV,3.3);
    rgb+=vec3(.076,.098,.121)*grazing*(.80+.20*wheel)*(1.-.66*gutter-.44*paint);
    float penumbra=max(.14+.031*(x+9.),aa);
    float litGap=1.-stripe(mod(s-.43*(x+9.)+3.66,8.)-4.,.53,penumbra);
    float shafts=litGap*(1.-smoothstep(-6.5,7.5,x))*(1.-rain*.75);
    vec3 shade=vec3(.442,.46,.494)+vec3(.716,.704,.67)*shafts;
    shade+=vec3(.326,.277,.2)*exp(-.3*abs(mod(s-2.+8.,16.)-8.)-.29*abs(x-8.));
    rgb*=mix(vec3(1.),shade,tunnel);
    float d=-pos.z;
    float br=exp(-abs(d+2.4)*2.1-abs(abs(pos.x-playerX)-.81)*4.);
    rgb+=vec3(.32,.012,.003)*br*brake;
    float light=smoothstep(1.8,4.6,d)*(1.-smoothstep(5.,33.,d))*(1.-smoothstep(1.4,2.4+d*.22,abs(pos.x-playerX)));

    rgb+=vec3(.92,.93,1.)*light*lamps*(.037+.29*beam+.088*rain);

    if(rain>.01&&capture<.5){
      float wet=rain*(1.-tunnel*.92);
      // Wheel tracks displace water. Depressions give sharper reflections,
      // with broken highlights on exposed stone near their boundaries.
      float level=.44*broad+.29*streak+1.36*stone+.53*grain.g*grit-.074*wheel+.05*gutter;
      float film=smoothstep(-.167,.166,level);
      float broken=1.19-.87*film;
      vec2 q=gl_FragCoord.xy/frameSize;
      q.x=1.-q.x;
      float ripple=texture2D(tarmac,p*.83+vec2(.0,.076*sin(clock*3.3))).r-.349;
      // Fade micro-slopes as the projected footprint grows. Otherwise each
      // unresolved grain makes reflected poles and tail lights jump at speed.
      vec2 slope=vec2(stone,-.36*stone)+grit*(vec2(grain.r,ripple-grain.g)+vec2(pits,chips)*.32);
      q+=broken*(slope*vec2(.025,.066)+vec2(streak,broad)*vec2(.003,.007))*(.15+.85*detail);
      vec2 blur=vec2(.00055,.0015+.012*broken)*max(.12,1.-dist*.024);
      // Preserve the bright core in puddles. The broad lobe is only useful
      // on rough nearby pavement, not the thin horizon or a smooth film.
      float spread=.16*smoothstep(.3,.95,broken)*detail;
      vec3 glint=texture2D(reflectionMap,q).rgb*(.6-spread);
      glint+=.2*(texture2D(reflectionMap,q+blur).rgb+texture2D(reflectionMap,q-blur).rgb);
      if(spread>0.){
        glint+=.5*spread*(textureLod(reflectionMap,q+blur*2.3,0.).rgb+textureLod(reflectionMap,q-blur*2.3,0.).rgb);
      }
      float amount=wet*(.126+.34*film+(.433+.18*film)*grazing)*(1.-paint*.59);
      rgb*=1.-wet*(.451+.163*film)*(1.-paint*.78);
      vec3 linear=pow(max(rgb,vec3(.0)),vec3(2.2));
      linear=mix(linear,glint,clamp(amount,.0,.81));
      linear+=vec3(.24,.004,.001)*br*(.5*lamps+brake)*wet;
      rgb=pow(max(linear,vec3(.0)),vec3(.4545));
    }
    if(jetGlow>.001){
      vec2 offset=pos.xz-vec2(playerX,0.);
      vec2 jet=vec2(dot(offset,vec2(jetAxis.y,-jetAxis.x)),dot(offset,jetAxis)-2.59);
      jet*=vec2(3.24,2.69-rain);
      float heat=jetGlow*exp(-dot(jet,jet))*(1.+rain*.46);
      rgb+=vec3(.029,.204,.508)*heat;
    }
`
