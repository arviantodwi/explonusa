// The worker's R channel saturates on both sides. A sharp crop retained
// during zoom-out must not turn distant land or water into a near shore.
const distance = `
float coastDistance(float red,float factor){
  float sd=(red*255.-64.)/8.;
  float d=sd*factor;
  if(factor>=1.)return d;
  float inland=smoothstep(7.,8.,-sd)*(1.-smoothstep(.75,1.,factor));
  d=mix(d,min(-20.,d),inland);
  return mix(d,max(22.,d),smoothstep(22.,23.875,sd));
}
`;

// Share coverage, never packed IDs or unbounded distances across fields.
const coast = `
uniform vec4 u_newRect;
uniform vec4 u_oldRect;
uniform vec4 u_retiredRect;
uniform vec3 u_fieldZooms;
uniform float u_arrival;

float coverageAt(vec2 p,vec4 rect,float z){
  if(z<=0.)return 0.;
  vec2 edge=min(p-rect.xy,rect.xy+rect.zw-p)*z;
  // swellRoom's furthest tap is 6.8 field units from the sample.
  return smoothstep(7.,22.,min(edge.x,edge.y));
}
vec2 coastWeights(vec2 p){
  float kept=coverageAt(p,u_oldRect,u_fieldZooms.y);
  float arrival=u_arrival;
  if(u_fieldZooms.z>0.){
    // A third crop inherits the detailed strip that would otherwise
    // fall back to home when its predecessor releases the texture slot.
    float prior=coverageAt(p,u_retiredRect,u_fieldZooms.z);
    arrival=max(arrival,prior*(1.-smoothstep(.9,1.,kept)));
  }
  float next=coverageAt(p,u_newRect,u_fieldZooms.x)*arrival;
  return vec2(next,kept*(1.-next));
}
`;

// Fail explicitly if a new approved shader changes a patch site.
function replace(source: string, from: string, to: string): string {
	if (!source.includes(from)) throw new Error(`Unexpected zoom shader: missing ${from}`);
	return source.replace(from, to);
}

export function coastalReliefSource(source: string): string {
	const start = source.indexOf('  vec2 q=atlasAt(p);');
	const end = source.indexOf('  float water=max(', start);
	if (start < 0 || end < 0) throw new Error('Unexpected zoom relief coastline');
	// Evaluate the approved domestic/foreign classification separately
	// before mixing coverage. A distant home sample may miss an entire
	// island, so it must never move another source's zero crossing.
	const classification = source.slice(
		source.indexOf('    float aa=', start),
		source.indexOf('    float refined=', start),
	);
	if (!classification.includes('float foreign=')) throw new Error('Unexpected zoom shore coverage');
	const helpers = `${distance}${coast}
uniform sampler2D u_newShore;
uniform sampler2D u_oldShore;
uniform vec4 u_validTerrain;
float priorLand(float red){return 1.-smoothstep(-.004,.0,red-64./255.);}
vec4 fieldCoverage(vec3 shore,float z,vec3 mask,float d){
    float sd=coastDistance(shore.r,u_zoom/z);
${classification}
    float edge=mix(mix(sd,min(d,-8.),frontier),d,mask.b);
    return vec4(domestic,foreign,clamp(edge,-8.,22.),priorLand(shore.r));
}`;
	const shader = replace(
		replace(source, 'void main(){', `${helpers}\nvoid main(){`),
		source.slice(start, end),
		`  float landWeight=priorLand(mask.r);
  if(insideRect(uv)){
    vec2 weights=coastWeights(p);
    float refined=smoothstep(1.12,1.55,u_zoom);
    vec4 home=vec4(mask.gb,clamp(d,-8.,22.),landWeight);
    vec4 result=home*(1.-weights.x-weights.y);
    if(weights.x>0.){
      vec2 q=(p-u_newRect.xy)/u_newRect.zw;
      result+=weights.x*fieldCoverage(texture2D(u_newShore,q).rgb,u_fieldZooms.x,mask,d);
    }
    if(weights.y>0.){
      vec2 q=(p-u_oldRect.xy)/u_oldRect.zw;
      result+=weights.y*fieldCoverage(texture2D(u_oldShore,q).rgb,u_fieldZooms.y,mask,d);
    }
    mask.gb=mix(home.xy,result.xy,refined);
    d=mix(home.z,result.z,refined);
    landWeight=result.w;
  }
`,
	);
	// A held mask also exposes the local terrain's inset edge. Ease only the
	// exposed strips into the coarse terrain underneath, with the same coast.
	return replace(
		shader,
		'gl_FragColor=vec4(clamp(c,0.,1.),1.);',
		`float alpha=landWeight;
  if(u_validTerrain.z>0.){
    vec4 edge=vec4(p-u_validTerrain.xy,u_validTerrain.xy+u_validTerrain.zw-p);
    vec4 exposed=edge-vec4(p-u_view.xy,u_view.xy+u_view.zw-p);
    vec4 width=clamp(-exposed*u_zoom,.001,32.);
    vec4 fade=smoothstep(vec4(0.),width,edge*u_zoom);
    alpha=min(min(fade.x,fade.y),min(fade.z,fade.w));
  }
  gl_FragColor=vec4(clamp(c,0.,1.),alpha);`,
	);
}

const fixedSurf = `float s=scale/local;
  float level=log2(max(1.,s*.56));
  float s0=exp2(floor(level))/.56;
  float w=smoothstep(0.,1.,fract(level));
  float t=u_still>0.?u_still:u_time;
  vec3 glow=mix(surf(p*s0,d,t),surf(p*(2.*s0),d,t),w);`;

export function fixedZoomTide(source: string): string {
	let shader = replace(
		replace(source, 'vec3 shade(', `${distance}\nvec3 shade(`),
		'(mask.r*255.-64.)/(8.*local)*u_factor',
		'coastDistance(mask.r,u_factor)/local',
	);
	// Relief stores a single land mask for prior resolution in its spare
	// alpha channel. Every layer reads the same base, even at crop edges.
	shader = replace(shader, '&&insideRect(atlasAt(p))', '');
	shader = replace(
		shader,
		'1.-smoothstep(-.004,.0,texture2D(u_shore,atlasAt(p)).r-64./255.)',
		'base.a',
	);
	return replace(
		shader,
		`float tideScale=scale/local;
  vec3 glow=surf(p*tideScale,d,u_still>0.?u_still:u_time);`,
		fixedSurf,
	);
}

export function coastalTideSource(source: string): string {
	let shader = replace(
		source,
		'vec3 shade(',
		`${coast}
uniform float u_layer;
vec3 shade(`,
	);
	// Each draw uses its own gated surf distance.
	shader = replace(
		shader,
		'vec2 p=worldAt(uv);',
		`vec2 p=worldAt(uv);
  vec2 weights=coastWeights(p);
  float alpha=1.;
  if(u_layer==0.){
    if(weights.x+weights.y>=1.)discard;
  }else if(u_layer==1.){
    if(weights.y<=0.)discard;
    alpha=weights.y/(1.-weights.x);
  }else{
    if(weights.x<=0.)discard;
    alpha=weights.x;
  }`,
	);
	return replace(shader, 'clamp(c,0.,1.),base.a', 'clamp(c,0.,1.),alpha');
}
