precision highp float;
/** @resolution */
uniform vec2 u_resolution;
/** @time */
uniform float u_time;
/** @mouse */
uniform vec2 u_mouse;
/** @content */
uniform sampler2D u_content;
/** @label Indonesian mainland and island IDs */
uniform sampler2D u_index;
/** @label Signed distances to shore and inland borders */
uniform sampler2D u_shore;
/** @label Region (-1 follows pointer)
 * @default -1
 * @range -1, 514
 */
uniform float u_region;
/** @label Island (-1 follows pointer)
 * @default -1
 * @range -1, 22700
 */
uniform float u_island;
/** @label Wave strength
 * @default 1
 * @range 0, 2
 */
uniform float u_reveal;
/** @label Veil strength
 * @default 1
 * @range 0, 1
 */
uniform float u_amount;
const vec2 frameSize=vec2(1920.,960.);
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
/** @label Index dimensions in texels */
uniform vec2 u_size;
/** @label Prior relief pass */
uniform sampler2D u_prior;
/** @label Prior camera rectangle */
uniform vec4 u_priorView;
/** @label Terrain resolve
 * @default 1
 * @range 0, 1
 */
uniform float u_resolve;
/** @label Previous region and island */
uniform vec2 u_old;
/** @label Selection blend
 * @default 1
 * @range 0, 1
 */
uniform float u_blend;
/** @label Still time in seconds (zero animates)
 * @default 0
 */
uniform float u_still;
float sat(float x){return clamp(x,0.,1.);}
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

vec2 mapSize(){return u_size;}
vec2 keys(vec2 uv){
  if(!insideRect(uv))return vec2(0.);
  vec2 size=mapSize();
  vec2 q=(floor(uv*size)+.5)/size;
  vec3 code=floor(texture2D(u_index,q).rgb*255.+.5);
  // Same region numbering as the original 514-name index. Each contiguous
  // BIG landmass is numbered by descending area. Zero region never selects.
  float key=dot(code,vec3(1.,256.,65536.));
  float island=floor((key+16.)/576.);
  return vec2(key-576.*island,island);
}
vec2 selection(){
  if(u_region>=0.)return vec2(u_region,u_island);
  vec2 point=u_mouse/u_resolution;
  if(!insideRect(point)||!insideRect(homeAt(worldAt(point))))return vec2(0.);
  vec2 uv=atFit()&&u_factor==1.?fitUV(point):atlasAt(worldAt(point));
  if(any(lessThan(uv,vec2(0.)))||any(greaterThan(uv,vec2(1.))))return vec2(0.);
  vec2 over=keys(uv);
  return over.x<.5?vec2(0.):over;
}
vec3 surf(vec2 p,float dist,float t){
  vec2 water=vec2(p.x-.48*p.y,p.y+.48*p.x);
  float current=field(water*.007+13.4);
  // One long swell with slightly staggered high water around each headland.
  float phase=t*1.309-.88+.58*sin(p.x*.010+p.y*.005)+1.15*(current-.5);
  float tide=.5+.5*sin(phase);
  float swell=smoothstep(.01,1.,tide);
  float power=mix(.58,1.19,swell);
  float shore=1.-smoothstep(-.5,.5,dist);
  vec3 rim=vec3(.13,.206,.213)*exp(min(0.,dist)*.47);
  if(dist<=-.5) return rim*power;

  float d=max(0.,dist);
  float ripples=field(water*vec2(.066,.42)+2.4*current);
  float reef=field(p*.06+current*4.1);
  float spray=noise(p*.65+ripples);
  float shallows=exp(-d*(.039+.09*current)*mix(1.27,.88,swell));
  vec3 c=vec3(.021,.197,.289)*shallows*(.40+reef);
  // Phase increases offshore. Advancing it sends successive crests inland.
  float angle=sqrt(d+.85)*(3.2+1.94*current)+5.35*current+4.56*reef+1.13*spray;
  angle+=t*2.62+.42*sin(phase);
  float wave=pow(clamp(.5+.5*sin(angle),0.,1.),5.);
  float brine=smoothstep(.04,.91,.46*spray+.54*reef);
  float breaker=(.25+wave*1.42)*brine*exp(-d*.075)*(.21+1.35*smoothstep(.26,.76,reef));
  float line=.7+.9*reef+.45*cos(phase);
  float foam=exp(-abs(d-line)*.86)*(.18+.42*spray)*(.34+.83*reef);
  c+=.76*vec3(.198,.584,.65)*breaker*(.4+1.07*reef);
  c+=.76*vec3(.67,.88,.92)*foam;
  return power*mix(c,rim,shore);
}

float bell(float x){return exp(-x*x);}
vec3 veil(vec3 base,float d,float shore,float amount){
  float lum=dot(base,vec3(.22,.69,.09));
  float room=1.-smoothstep(.21,.79,lum);
  float pool=smoothstep(-1.,6.,d);
  float penumbra=smoothstep(-23.,12.,d);
  float film=bell((d-.3)/1.12);
  float light=(pool*.88+penumbra*.12)*room;
  vec3 c=base*(.91+.09*penumbra);
  c+=light*(base*vec3(.48,.43,.30)+vec3(.027,.044,.05));
  c+=smoothstep(1.,6.,shore)*room*(vec3(.077,.105,.132)*bell((d-2.)/8.)+vec3(.186,.215,.253)*film);
  return mix(base,c,amount*smoothstep(0.,3.8,shore));
}
// A common moon-blue value holds the selected area together across
// deep shadow and bright lowlands. Restore small ridges independently
// of broad lighting, without sampling neighboring region IDs.
float groundLight(vec2 uv){
  return dot(texture2D(u_content,clamp(uv,0.,1.)).rgb,vec3(.22,.69,.09));
}
vec3 localVeil(vec3 base,float boundary,float shore,float amount){
  vec2 uv=gl_FragCoord.xy/u_resolution;
  vec2 r=clamp(u_resolution.y/360.,2.,7.)/u_resolution;
  vec2 dx=vec2(r.x,0.),dy=vec2(0.,r.y);
  float nearby=.25*(groundLight(uv+dx)+groundLight(uv-dx)+groundLight(uv+dy)+groundLight(uv-dy));
  float detail=clamp(dot(base,vec3(.22,.69,.09))-nearby,-.07,.09)*u_resolve;
  vec3 wash=vec3(.166,.366,.520)+.24*base;
  wash+=vec3(.64,.85,.94)*detail*smoothstep(1.,4.,shore);
  wash+=.32*max(base-vec3(.29,.44,.58),vec3(0.));
  float film=bell((boundary-.3)/1.12);
  wash+=smoothstep(1.,6.,shore)*(vec3(.047,.072,.088)*bell((boundary-2.)/8.)+vec3(.175,.205,.24)*film);
  return mix(base,wash,amount*smoothstep(-.45,1.4,shore));
}
// Only extend the soft penumbra across an edge shared with the active place.
bool abuts(vec2 q,float id,float gap){
  vec2 dx=vec2(2.+gap*2.2,0.)/mapSize();
  vec2 dy=vec2(0.,2.+gap*2.2)/mapSize();
  return abs(keys(q+dx).x-id)<.5||abs(keys(q-dx).x-id)<.5||
         abs(keys(q+dy).x-id)<.5||abs(keys(q-dy).x-id)<.5;
}
// Only reduce radiance on the active water side of a Voronoi seam.
// No filtering of the packed index, land ownership or hit targets.
float onIsland(vec2 q,float island){return 1.-step(.5,abs(keys(q).y-island));}
float swellRoom(vec2 q,float island,float gap){
  vec2 r=(1.8+min(5.,gap*.55))*u_factor/(u_atlas.zw*u_zoom);
  vec2 x=vec2(r.x,0.),y=vec2(0.,r.y);
  vec2 a=.7071*(x+y),b=.7071*(x-y);
  float room=onIsland(q+x,island)+onIsland(q-x,island)+onIsland(q+y,island)+onIsland(q-y,island)
            +onIsland(q+a,island)+onIsland(q-a,island)+onIsland(q+b,island)+onIsland(q-b,island);
  return mix(1.,smoothstep(3.,8.,room),smoothstep(0.,1.5,gap));
}
vec3 shade(vec3 base,vec2 p,vec2 activeID,float exposure,float wave){
  if(activeID.x<.5||!insideRect(homeAt(p)))return base;
  // Preserve the responsive sampling expression at Fit. A rounded
  // intermediate world point can flip ownership on a texel boundary.
  vec2 q=atFit()&&u_factor==1.?homeAt(fitUV(gl_FragCoord.xy/u_resolution)*homeSize-homeOffset):atlasAt(p);
  if(any(lessThan(q,vec2(0.)))||any(greaterThan(q,vec2(1.))))return base;
  vec2 id=keys(q);
  bool focus=abs(id.x-activeID.x)<.5;
  bool sameIsland=activeID.y>.5&&abs(id.y-activeID.y)<.5;
  if(!sameIsland&&!focus)return base;
  vec3 mask=texture2D(u_shore,q).rgb;
  float scale=mapScale();
  float local=.56+.44*smoothstep(1.,18.,scale);
  float adapted=smoothstep(1.,1.12,scale);
  float d=(mask.r*255.-64.)/(8.*local)*u_factor*mix(1.,clamp(u_resolution.x/1400.,.5,1.),adapted);
  vec3 c=base;
  // A real subpixel island can have a rounded signed distance of zero.
  if(id.x>.5){
    float boundary=mask.g*255./18./local*u_factor*mix(1.,clamp(u_resolution.x/1920.,.55,1.),adapted);
    float farView=1.-smoothstep(1.,16.,scale);
    if(focus){
      float balance=smoothstep(1.12,5.6,scale);
      if(balance<1.)c=veil(base,boundary,-d,exposure);
      if(balance>0.)c=mix(c,localVeil(base,boundary,-d,exposure),balance);
      c+=exposure*(vec3(.052,.075,.092)*farView+vec3(.033,.052,.062)*(1.-smoothstep(.0,7.,-d)));
      c+=exposure*farView*vec3(.21,.25,.29)*(1.-smoothstep(.15,1.6,boundary))*smoothstep(.0,2.5,-d);
    }else if(farView<.999&&boundary<10.&&abuts(q,activeID.x,mask.g*255./18.)){
      c=mix(veil(c,-boundary,-d,exposure),c*(1.-.09*exposure),max(farView,smoothstep(6.5,10.,boundary)));
    }else{
      c*=1.-.09*exposure;
    }
  }
  if(!sameIsland||wave<=0.||mask.b<.01||d<=-10.||d>=53.)return c;
  float fade=smoothstep(-10.,-6.,d)*(1.-smoothstep(32.,53.,d));
  // The view worker stops assigning offshore island IDs at 22 field units.
  // Fade the outer swell before the last valid sample, never the land keys.
  if(scale>u_factor*1.001){
    float offshore=(mask.r*255.-64.)/8.;
    fade*=1.-smoothstep(10.,21.75,offshore);
    if(offshore>0.)fade*=swellRoom(q,activeID.y,offshore);
  }
  float vignette=1.09-.53*smoothstep(.34,.76,length(p/frameSize-vec2(.55,.54)));
  float tideScale=scale/local;
  vec3 glow=surf(p*tideScale,d,u_still>0.?u_still:u_time);
  return c+glow*(wave*mask.b*fade*vignette*(1.+.18*(1.-smoothstep(1.,14.,scale))));
}
void main(){
  vec2 uv=gl_FragCoord.xy/u_resolution;
  vec4 base=texture2D(u_content,uv);
  vec2 p=worldAt(uv);
  // Register the old terrain in map coordinates before fading. Draw
  // the tide and borders afterwards so the pointer stays responsive.
  if(u_resolve<1.&&insideRect(homeAt(p))&&insideRect(atlasAt(p))){
    vec2 oldUV=(p-u_priorView.xy)/u_priorView.zw;
    vec2 edge=min(oldUV,1.-oldUV);
    float coverage=smoothstep(.0,.028,min(edge.x,edge.y));
    float land=1.-smoothstep(-.004,.0,texture2D(u_shore,atlasAt(p)).r-64./255.);
    base.rgb=mix(base.rgb,texture2D(u_prior,oldUV).rgb,coverage*land*(1.-u_resolve));
  }
  vec3 c=shade(base.rgb,p,selection(),u_amount,u_reveal);
  if(u_blend<1.)c=mix(shade(base.rgb,p,u_old,u_amount,u_reveal),c,u_blend);
  gl_FragColor=vec4(clamp(c,0.,1.),base.a);
}

