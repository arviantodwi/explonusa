precision highp float;
uniform vec2 u_resolution;
uniform sampler2D u_scene;
uniform vec4 u_view;

void main() {
	vec2 p = gl_FragCoord.xy / u_resolution;
	vec2 world = u_view.xy + vec2(p.x, 1.0 - p.y) * u_view.zw;
	vec2 uv = vec2(world.x / 1600.0, 1.0 - world.y / 960.0);
	vec3 c = vec3(0.015686, 0.039216, 0.082353);
	if (uv.x >= 0.0 && uv.x <= 1.0 && uv.y >= 0.0 && uv.y <= 1.0) {
		c = texture2D(u_scene, uv).rgb;
	}
	gl_FragColor = vec4(c, 1.0);
}
