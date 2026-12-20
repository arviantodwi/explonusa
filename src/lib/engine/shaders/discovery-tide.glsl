precision highp float;
/** @resolution */
uniform vec2 u_resolution;
/** @label Phase
 * @range 0, 6.28
 * @default 1.2
 */
uniform float u_phase;
void main(){
  vec2 p = gl_FragCoord.xy/u_resolution*2.-1.;
  float r=length(p);
  float z=sqrt(max(.0,1.-r*r));
  float v=p.y+.24*sin(p.x*3.6+u_phase-.85)*(.36+.64*z)+.16*p.x;
  vec3 sky=mix(vec3(.15,.51,.91),vec3(.66,.97,.98),smoothstep(-1.,.1,v));
  vec3 sea=mix(vec3(.05,.17,.48),vec3(.13,.74,.88),smoothstep(.0,1.,v));
  vec3 col=mix(sky,sea,smoothstep(-.16,.12,v));
  for(int i=0;i<8;i++){
    float f=float(i)/7.;
    float y=v-.065-.46*f+f*.41*sin(p.x*3.-1.5+u_phase*.5);
    col+=vec3(.16,.34,.4)*exp(-abs(y)*35.)*(1.-f*.63);
  }
  col+=vec3(.3,.38,.43)*exp(-abs(v+.105)*13.);
  col+=vec3(.44,.5,.62)*pow(1.-z,2.6);
  col+=vec3(.25,.29,.32)*exp(-15.*dot(p+vec2(.34,.49),p+vec2(.34,.49)));
  gl_FragColor=vec4(clamp(col,0.,1.),1.);
}
