precision highp float;
/** @resolution */
uniform vec2 u_resolution;
/** @label Mapzen ranges and slopes */
uniform sampler2D u_overview;
/** @label Coast, Indonesia and neighbor coverage
 * @mipmap
 */
uniform sampler2D u_coverage;
/** @label Extended coasts and relief beyond the home view */
uniform sampler2D u_wings;
/** @label North and south context for tall viewports */
uniform sampler2D u_caps;
/** @label Neighbor brightness
 * @default 1
 * @range 0.5, 1.5
 */
uniform float u_context;
/** @label Moon elevation
 * @default 0.62
 * @range 0, 2
 */
uniform float u_angle;
/** @label Light direction in degrees
 * @default 155.77
 * @range 0, 360
 */
uniform float u_azimuth;
/** @label Ridge contrast
 * @default 1.1
 * @range 0, 2
 */
uniform float u_detail;
const vec2 frameSize=vec2(1920.,960.);
// Expanded Mapzen atlas. Indonesia keeps its original grid, slopes and light.
const vec2 origin=vec2(-8.3456875,-132.5);
const vec2 landSize=vec2(1936.691375,1162.5);
// JQrJM, BIG June 2026, 20% coast / 10% inland. Home is [0,-64.8,1920,1152] from the top.
// Preserve the old light and water coordinates; WebGL measures y from the bottom.
const vec2 homeSize=vec2(1920.,1152.);
const vec2 homeOffset=vec2(0.,127.2);

// World rectangles are GL bottom-left (L, 960-T-H, W, H). Field and
// crop can be padded and remain fixed while the camera moves.
/** @label Camera world rectangle */
uniform vec4 u_view;
/** @label Shore and index world rectangle */
uniform vec4 u_atlas;
/** @label Camera zoom
 * @default 1
 * @range 1, 160
 */
uniform float u_zoom;
/** @label Camera zoom divided by mask zoom
 * @default 1
 */
uniform float u_factor;
// Keep operation order at Fit: rounding near a packed texel boundary
// can otherwise move an island ID by one pixel. Pan always uses u_view.
vec2 fitUV(vec2 screen){
  float aspect=u_resolution.x/u_resolution.y;
  vec2 span=vec2(max(1.,aspect*.5),max(5./6.,(5./3.)/aspect));
  return .5+(screen-.5)*span;
}
bool atFit(){
  vec2 center=u_view.xy+.5*u_view.zw;
  return u_zoom==1.&&all(lessThan(abs(center-vec2(960.,448.8)),vec2(.0005)))&&
    abs(u_view.z-max(1920.,960.*u_resolution.x/u_resolution.y))<.001;
}
vec2 worldAt(vec2 uv){
  if(atFit())return fitUV(uv)*homeSize-homeOffset;
  return u_view.xy+uv*u_view.zw;
}
vec2 homeAt(vec2 p){return (p+homeOffset)/homeSize;}
vec2 atlasAt(vec2 p){return (p-u_atlas.xy)/u_atlas.zw;}
bool insideRect(vec2 uv){return all(greaterThanEqual(uv,vec2(0.)))&&all(lessThanEqual(uv,vec2(1.)));}
float mapScale(){return u_zoom;}
/** @label Worker distances and tide eligibility */
uniform sampler2D u_shore;
/** @label Mapzen mid or local relief */
uniform sampler2D u_terrain;
/** @label Terrain world rectangle */
uniform vec4 u_crop;
/** @label DEM step in prototype units
 * @default 1
 */
uniform float u_step;
/** @label Overview to terrain
 * @default 0
 * @range 0, 1
 */
uniform float u_definition;
float metric(){return u_step;}
vec2 terrainAt(vec2 p){return (p-u_crop.xy)/u_crop.zw;}
float sq(float x){return x*x;}
float hash21(vec2 p){
  vec3 p3=fract(p.xyx*vec3(.1031,.1030,.0973));
  p3+=dot(p3,p3.yzx+33.33);
  return fract((p3.x+p3.y)*p3.z);
}
float noise(vec2 p){
  vec2 i=floor(p), f=fract(p);
  f=f*f*(3.-2.*f);
  return mix(mix(hash21(i),hash21(i+vec2(1.,0.)),f.x),
        mix(hash21(i+vec2(0.,1.)),hash21(i+vec2(1.)),f.x),f.y);
}
float field(vec2 p){
  const mat2 turn=mat2(1.68,1.16,-1.16,1.68);
  float a=.529*noise(p);p=turn*p+2.714;
  a+=.264*noise(p);p=turn*p+3.7;
  a+=.136*noise(p);p=turn*p-2.97;
  return a+.071*noise(p);
}

// Reflect just the sky and water. Coast and administrative masks stay in map space.
vec2 skyAt(vec2 p){
  vec2 uv=p/frameSize;
  float outside=uv.y-clamp(uv.y,0.,1.);
  float extend=1.-smoothstep(1.35,1.666667,u_resolution.x/u_resolution.y);
  uv.y=clamp(uv.y,0.,1.)+extend*outside;
  if(cos(radians(u_azimuth))<0.) uv.x=1.-uv.x;
  return uv;
}
vec3 ocean(vec2 p,float d){
  vec2 uv=skyAt(p);
  vec2 sky=uv*frameSize;
  vec2 reflection=vec2(sky.x-.48*sky.y,sky.y+.48*sky.x);
  if(cos(radians(u_azimuth))<0.) p.x=frameSize.x-p.x;
  p*=mapScale();
  vec2 water=vec2(p.x-.48*p.y,p.y+.48*p.x);
  float current=field(water*.006+13.4);
  float ripples=field(water*vec2(.066,.42)+2.4*current);
  float cap=noise(water*vec2(.215,.77)+ripples*1.2);
  float moonPath=exp(-sq((reflection.x-1154.)/173.)-sq((reflection.y-1680.)/408.));
  float bloom=exp(-sq((reflection.x-1172.)/420.)-sq((reflection.y-1705.)/810.));
  float sparkle=smoothstep(1.05,6.,mapScale());
  float flash=pow(max(0.,.74*ripples+.26*cap),5.7);
  float surface=(.22+.91*current)*mix(.132+1.82*flash,.17+5.*flash,sparkle);
  vec3 c=mix(vec3(.006,.012,.046),vec3(.012,.061,.144),.87*current+.13*uv.y);
  c+=vec3(.116,.205,.369)*bloom*(.38+surface*.53)*mix(.84,1.,sparkle);
  c+=vec3(.533,.752,.951)*moonPath*surface;
  float shelter=exp(-max(0.,d)*(.16+.15*current))*(1.-smoothstep(15.,22.,d));
  c=c*(1.-.57*shelter)+vec3(.007,.027,.048)*shelter*(.48+ripples);
  float haze=field(vec2(sky.x*.0023,sky.y*.018-sky.x*.006)+field(sky*.009));
  c+=vec3(.025,.039,.098)*sq(uv.y)*smoothstep(.31,.79,haze);
  c*=1.09-.53*smoothstep(.34,.76,length(uv-vec2(.55,.54)));
  return c+vec3(mix(.006,.012,sparkle)*(hash21(p)-.5));
}

// National relief. Red is 3.6 * sqrt(height in metres). Green and blue
// are the east and north slopes of the same filtered Mapzen elevation.
// Carry broad ridges and their shadows across the island at small sizes.
float rangeHeight(vec2 p){
  return sq(texture2D(u_overview,clamp((p-origin)/landSize,.0001,.9999)).r)*(255.*255./(3.6*3.6));
}
vec3 overviewLand(vec2 p,float d){
  vec3 a=texture2D(u_overview,clamp((p-origin)/landSize,.0001,.9999)).rgb;
  float metres=sq(a.r)*(255.*255./(3.6*3.6));
  vec2 encoded=(a.gb*255.-128.)/35.;
  vec2 gradient=16.*(exp(encoded)-exp(-encoded));
  float angle=radians(u_azimuth);
  vec2 direction=vec2(cos(angle),sin(angle));
  vec3 moon=normalize(vec3(direction,.062+.17*u_angle));
  float high=smoothstep(55.,1440.,metres);
  // Bring out river basins in the plains without lifting every small peak.
  float plain=exp(-metres/165.);
  float relief=.00225+u_detail*(.00057+.0065*plain+.009*exp(-metres/55.));
  vec3 normal=normalize(vec3(-gradient*relief,1.));
  float lit=max(dot(normal,moon),0.);

  // Only six lookups along the moon path at this scale.
  float slope=-1.;
  float t=2.;
  for(int i=0;i<6;i++){
    float height=rangeHeight(p+direction*t);
    slope=max(slope,(height-metres-26.)/t);
    t*=1.86;
  }
  float threshold=19.+55.*u_angle;
  float sky=1.-smoothstep(threshold-34.,threshold+54.,slope);
  float light=pow(lit,.83)*(.16+.84*sky);
  float crest=smoothstep(210.,2020.,metres);
  vec3 c=mix(vec3(.053,.133,.216),vec3(.026,.079,.141),high);
  c+=vec3(.014,.036,.055)*sky;
  c+=vec3(.018,.041,.047)*(1.-plain)*(1.-high);
  c-=vec3(.008,.023,.031)*exp(-metres/24.);
  c+=mix(vec3(.167,.309,.433),vec3(.32,.55,.70),crest)*light;
  c+=vec3(.31,.51,.66)*sq(light)*(.20+.56*crest);
  c+=vec3(.008,.021,.042)*crest;
  // A narrow, dark waterline keeps small islands distinct.
  return c*(1.-.12*exp(min(0.,d)*1.38));
}

// Convert to B8's height convention before computing relief and occlusion.
vec3 reliefAt(vec2 p){
  vec3 sampleRGB=texture2D(u_terrain,clamp(terrainAt(p),.001,.999)).rgb;
  sampleRGB.r*=4.58/3.6;
  return sampleRGB;
}
float heightAt(vec2 p){
  return sq(reliefAt(p).r);
}
vec3 band(vec2 p,float stepSize,float h,float gain){
  vec2 x=vec2(stepSize,0.),y=x.yx;
  float w=heightAt(p-x),e=heightAt(p+x),n=heightAt(p+y),s=heightAt(p-y);
  vec2 slope=vec2(e-w,n-s)*(gain/stepSize);
  float relief=(h-(w+e+n+s)*.25)*3100.;
  return vec3(slope,relief);
}
float compressRelief(float difference,float rangeM){
  return difference*inversesqrt(difference*difference+rangeM*rangeM);
}

// Use the same horizon samples as Last light for terrain occlusion.
float exposure(vec2 p,float h,vec2 direction,float stepSize,float gain){
  float steep=-.10;
  float t=1.4;
  for(int k=0;k<18;k++){
    float distanceToRidge=t*stepSize;
    vec2 q=p+direction*distanceToRidge;
    float bias=.0019+.006*metric();
    float slope=(heightAt(q)-h-bias)*(2.*gain)/distanceToRidge;
    steep=max(steep,slope);
    t=t*1.218+1.05;
  }
  float rise=.006+.052*u_angle;
  return 1.-smoothstep(rise-.021,rise+.029,steep);
}

vec3 localLand(vec2 p,float d){
  vec3 a=reliefAt(p);
  float h=sq(a.r);
  // One map unit spans about 3.13 km, versus 137 m in the Bali study.
  // Widen the footprint for the coarser atlas and ease off as tiles refine.
  float k=metric();
  float footprint=mix(1.23,.47,smoothstep(.025,.125,k))+.17*smoothstep(.16,.75,k);
  float stepSize=k*footprint;
  float gain=.495*mix(1.,1.62,smoothstep(.025,1.,k));
  vec3 fine=band(p,1.1*stepSize,h,gain);
  vec3 small=band(p,3.3*stepSize,h,gain);
  vec3 broad=band(p,7.*stepSize,h,gain);
  vec3 valley=band(p,15.*stepSize,h,gain);
  // A distant ridge occupies just a few pixels. Favour its broad face
  // over individual rock highlights until finer terrain arrives.
  float farView=smoothstep(.045,.90,k);
  vec2 slope=mix(.56*fine.xy+.31*small.xy+.13*broad.xy,
                 .22*fine.xy+.46*small.xy+.32*broad.xy,farView);
  vec3 normal=normalize(vec3(-slope*3.7,1.));
  float angle=radians(u_azimuth);
  vec2 direction=vec2(cos(angle),sin(angle));
  vec3 moon=normalize(vec3(direction,.062+.17*u_angle));
  float lit=max(dot(normal,moon),0.);
  float sky=exposure(p,h,direction,stepSize,gain);
  float visibility=mix(sky,smoothstep(.14,.64,lit),farView*.32);
  float light=pow(lit,.79)*(.09+.91*visibility)*(1.-.055*farView);
  float ridge=smoothstep(.35,.9,a.b);

  // Keep the smaller valleys visible on shallow slopes in the moon's shadow.
  float low=1.-smoothstep(.037,.199,h);
  float gentle=1.-smoothstep(.031,.175,length(small.xy));
  float focus=low*(.15+.85*gentle);
  float detail=focus*u_detail*(1.-.26*farView);
  float banks=.31*compressRelief(small.z-.71*fine.z,8.);
  float folds=.45*compressRelief(broad.z-.73*small.z,15.);
  float valleys=.24*compressRelief(valley.z-.58*broad.z,29.);
  float crest=banks+folds+valleys;
  float level=smoothstep(.002,.37,a.r);
  vec3 c=mix(vec3(.009,.029,.076),vec3(.057,.145,.237),.30+.40*a.b+.27*min(1.,h));
  c*=vec3(.56,.68,.75)+.76*sq(a.b);
  c+=low*mix(vec3(.035,.096,.130),vec3(.032,.067,.103),level);
  c+=detail*vec3(.074,.123,.148)*crest;
  float groundSlope=dot(-(small.xy*.56+broad.xy*.34+valley.xy*.1),direction);
  c+=detail*vec3(.025,.045,.061)*clamp(groundSlope*8.,-.43,.39);
  c+=vec3(.012,.029,.046)*sky*(.36+.65*a.b);
  // Keep narrow islands legible against the water at country scale.
  c+=farView*vec3(.012,.030,.045)*(.4+.6*a.b+.48*(1.-low));

  // Midnight blue, blue-grey faces and ice-blue peaks from Moonlit breakers.
  vec3 face=mix(vec3(.174,.326,.471),vec3(.411,.626,.744),smoothstep(.10,.64,h));
  c+=face*light*(.68+.51*a.b);
  c+=vec3(.411,.626,.744)*sq(light)*(.28+.46*ridge)*(1.-.41*farView);
  c=max(c,vec3(.012,.035,.063)+low*vec3(.011,.019,.028));
  return c*(1.-.16*exp(min(0.,d)*1.15));
}
// The national view takes seven samples of the small atlas. Only sample
// the detailed terrain once there is enough screen space for its ridges.
vec3 terrainLand(vec2 p,float d){
  vec3 distant=vec3(0.);
  vec3 local=vec3(0.);
  if(u_definition<=0.||!insideRect(terrainAt(p)))return overviewLand(p,d);
  if(u_definition<1.)distant=overviewLand(p,d);
  if(u_definition>0.)local=localLand(p,d);
  return mix(distant,local,u_definition);
}
vec3 finish(vec3 c,vec2 p){
  vec2 uv=skyAt(p);
  float sky=exp(-sq((uv.x-.87)*2.6)-sq((uv.y-.89)*2.5));
  c+=vec3(.006,.016,.032)*sky;
  return c*(1.15-.075*u_definition*(1.-smoothstep(.045,.90,metric()))-.24*smoothstep(.36,.80,length(uv-vec2(.55,.54))));
}

// Supersampled area fractions keep small islands visible without inventing a
// coast between countries. All countries share a continuous elevation field.
void main(){
  vec2 p=worldAt(gl_FragCoord.xy/u_resolution);
  vec2 uv=atFit()?fitUV(gl_FragCoord.xy/u_resolution):homeAt(p);
  // The context strip contains 768 world units on either side of BIG.
  // Natural Earth 10m land and Mapzen Terrarium z6, shade at the home light.
  // R: signed distance, G: fractional land, B: relief luminance.
  bool west=uv.x<0.;
  bool wing=west||uv.x>1.;
  float footprint=atFit()?1./min(u_resolution.x,2.*u_resolution.y):u_view.z/(homeSize.x*u_resolution.x);
  vec2 texel=max(vec2(.5/3840.,.5/2304.),vec2(1.,5./3.)*footprint);
  vec3 mask=texture2D(u_coverage,clamp(uv,texel,1.-texel)).rgb;
  float off=abs(uv.x-.5)-.5;
  float tx=.5+sign(uv.x-.5)*clamp(off*1.25,.5/2304.,.5-.5/2304.);
  vec3 rim=texture2D(u_wings,vec2(tx,uv.y)).rgb;
  float relief=rim.b*.88+.012;
  float join=smoothstep(-.75*footprint,.75*footprint,off);
  mask=mix(mask,vec3(rim.r,0.,rim.g),join);
  if(off>.4)mask=vec3(1.,0.,0.);
  if(uv.y<0.||uv.y>1.)mask=vec3(1.,0.,0.);
  // North and south are foreign context only. The upper strip overlaps 288
  // units into the home mask to join Thailand to the Malaysian Peninsula.
  // RGB = coast distance, land coverage and Terrarium z5 luminance.
  float tall=max(0.,1.-.6*u_resolution.x/u_resolution.y);
  if(tall>0.&&uv.x>=0.&&uv.x<=1.){
    float north=(uv.y-1.)*1152.;
    float south=-uv.y*1152.;
    bool bridge=north> -288.&&uv.x<.39;
    if(north>0.||south>0.||bridge){
      bool upper=north>south;
      float gap=upper?north:south;
      float v=upper?(gap>0.?max(1312.5,1312.+north):min(1311.5,1312.+north)):min(1023.5,1024.-south);
      vec2 capUV=vec2(clamp(uv.x,texel.x,1.-texel.x),clamp(v,.5,2335.5)/2336.);
      vec3 cap=texture2D(u_caps,capUV).rgb;
      if(gap>0.){
        mask=vec3(cap.r,0.,cap.g);
        relief=cap.b*.88+.012;
        wing=true;
      }else if(bridge){
        float ramp=smoothstep(-288.,-262.,north)*smoothstep(0.,.075,tall);
        mask.rb=mix(mask.rb,vec2(cap.r,cap.g),ramp);
      }
      if(gap>950.)mask=mix(mask,vec3(1.,0.,0.),smoothstep(950.,1023.,gap));
    }
  }
  float d=(mask.r*255.-64.)/8.*u_zoom;
  // At home, use the BIG area fractions verbatim. The worker replaces
  // domestic coverage, not the foreign coastline or the wide-screen wings.
  // Field z=1 is the baked atlas, not a worker mask.
  vec2 q=atlasAt(p);
  if(insideRect(uv)&&insideRect(q)&&u_zoom>u_factor*1.001){
    vec3 shore=texture2D(u_shore,q).rgb;
    float sd=(shore.r*255.-64.)/8.*u_factor;
    float aa=clamp(u_view.z*u_zoom/u_resolution.x*.64,.35,3.);
    float domestic=1.-smoothstep(-aa,aa,sd);
    // A frontier is a change of ownership, not an ocean inlet. Continue
    // the same relief under the slate side and remove the waterline there.
    float frontier=(1.-shore.b)*smoothstep(.80,1.,mask.g+mask.b)*(1.-step(254.5,shore.r*255.));
    float foreign=(1.-domestic)*max(mask.b,frontier);
    float refined=smoothstep(1.12,1.55,u_zoom);
    mask.gb=mix(mask.gb,vec2(domestic,foreign),refined);
    float coast=mix(sd,min(d,-8.),frontier);
    d=mix(d,mix(coast,d,mask.b),refined);
  }
  float water=max(0.,1.-mask.g-mask.b);
  vec3 c=vec3(0.);
  if(water>.0)c=water*ocean(p,d);
  if(mask.g+mask.b>0.){
    vec3 land=finish(wing?vec3(relief*(1.-.12*exp(min(0.,d)*1.38))):terrainLand(p,d),p);
    float light=min(.72,dot(land,vec3(.22,.69,.09)));
    vec3 slate=vec3(.042,.069,.111)+light*vec3(.15,.19,.218);
    c+=mask.g*land+mask.b*slate*u_context;
  }
  float margin=max(-uv.y,uv.y-1.);
  c=mix(c,vec3(.012,.026,.059),smoothstep(.0,.84,margin)*.92);
  gl_FragColor=vec4(clamp(c,0.,1.),1.);
}
