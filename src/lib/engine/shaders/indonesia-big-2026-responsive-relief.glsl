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
// FYyWe, BIG June 2026, 20% coast / 10% inland. Home is [0,-64.8,1920,1152] from the top.
// Preserve the old light and water coordinates; WebGL measures y from the bottom.
const vec2 homeSize=vec2(1920.,1152.);
const vec2 homeOffset=vec2(0.,127.2);

// Map from the screen to the BIG atlas. Limit the visible width of the home
// rectangle to twice the viewport height; outlying pixels see more geography.
vec2 cameraUV(vec2 screen){
  float aspect=u_resolution.x/u_resolution.y;
  vec2 span=vec2(max(1.,aspect*.5),max(5./6.,(5./3.)/aspect));
  return .5+(screen-.5)*span;
}
vec2 worldAt(vec2 uv){return uv*homeSize-homeOffset;}
vec2 atlasAt(vec2 p){return (p+homeOffset)/homeSize;}
float mapScale(){return 1.;}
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

vec3 finish(vec3 c,vec2 p){
  vec2 uv=skyAt(p);
  float sky=exp(-sq((uv.x-.87)*2.6)-sq((uv.y-.89)*2.5));
  c+=vec3(.006,.016,.032)*sky;
  return c*(1.15-.24*smoothstep(.36,.80,length(uv-vec2(.55,.54))));
}

// Supersampled area fractions keep small islands visible without inventing a
// coast between countries. All countries share a continuous elevation field.
void main(){
  vec2 uv=cameraUV(gl_FragCoord.xy/u_resolution);
  vec2 p=worldAt(uv);
  // The context strip contains 768 world units on either side of BIG.
  // Natural Earth 10m land and Mapzen Terrarium z6, shade at the home light.
  // R: signed distance, G: fractional land, B: relief luminance.
  bool west=uv.x<0.;
  bool wing=west||uv.x>1.;
  float footprint=1./min(u_resolution.x,2.*u_resolution.y);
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
  float d=(mask.r*255.-64.)/8.;
  float water=max(0.,1.-mask.g-mask.b);
  vec3 c=vec3(0.);
  if(water>.0)c=water*ocean(p,d);
  if(mask.g+mask.b>0.){
    vec3 land=finish(wing?vec3(relief*(1.-.12*exp(min(0.,d)*1.38))):overviewLand(p,d),p);
    float light=min(.72,dot(land,vec3(.22,.69,.09)));
    vec3 slate=vec3(.042,.069,.111)+light*vec3(.15,.19,.218);
    c+=mask.g*land+mask.b*slate*u_context;
  }
  float margin=max(-uv.y,uv.y-1.);
  c=mix(c,vec3(.012,.026,.059),smoothstep(.0,.84,margin)*.92);
  gl_FragColor=vec4(clamp(c,0.,1.),1.);
}
