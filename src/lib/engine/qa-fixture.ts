import zoomReliefSource from './shaders/indonesia-big-2026-zoom-relief.glsl?raw';
import responsiveReliefSource from './shaders/indonesia-big-2026-responsive-relief.glsl?raw';
import responsiveTideSource from './shaders/indonesia-big-2026-responsive-tide.glsl?raw';
import zoomTideSource from './shaders/indonesia-big-2026-zoom-tide.glsl?raw';
import displaySource from './shaders/display.glsl?raw';

interface QaPreset {
	name: string;
	frameId: string;
	cameraTopLeft: [number, number, number, number];
	pointerTopLeftPx: [number, number] | null;
	relief: Record<string, unknown>;
	tide: Record<string, unknown>;
}

interface QaDocument {
	resolution: [number, number];
	timeSeconds: number;
	presets: QaPreset[];
}

const VERTEX = 'attribute vec2 pos; void main(){gl_Position=vec4(pos,0.,1.);}';
const QA_BASE = '/__zoomqa__/';
const ASSET_ROOT = 'assets/shaders/textures/';

function assetUrl(path: string): string {
	const name = path.startsWith(ASSET_ROOT) ? path.slice(ASSET_ROOT.length) : path.split('/').pop();
	return `${QA_BASE}${name}`;
}

function compile(
	gl: WebGLRenderingContext,
	type: number,
	source: string,
	label: string,
): WebGLShader {
	const shader = gl.createShader(type);
	if (!shader) throw new Error(`fixture ${label} shader creation failed`);
	gl.shaderSource(shader, source);
	gl.compileShader(shader);
	if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
		throw new Error(`fixture ${label} compile failed: ${gl.getShaderInfoLog(shader)}`);
	}
	return shader;
}

function program(
	gl: WebGLRenderingContext,
	source: string,
	label: string,
): { prog: WebGLProgram; uniforms: Record<string, WebGLUniformLocation> } {
	const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX, `${label} vertex`);
	const fragment = compile(gl, gl.FRAGMENT_SHADER, source, `${label} fragment`);
	const prog = gl.createProgram();
	if (!prog) throw new Error(`fixture ${label} program creation failed`);
	gl.attachShader(prog, vertex);
	gl.attachShader(prog, fragment);
	gl.bindAttribLocation(prog, 0, 'pos');
	gl.linkProgram(prog);
	gl.deleteShader(vertex);
	gl.deleteShader(fragment);
	if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
		throw new Error(`fixture ${label} link failed: ${gl.getProgramInfoLog(prog)}`);
	}
	const uniforms: Record<string, WebGLUniformLocation> = {};
	const count = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS) as number;
	for (let i = 0; i < count; i++) {
		const info = gl.getActiveUniform(prog, i);
		if (!info) continue;
		const loc = gl.getUniformLocation(prog, info.name);
		if (loc) uniforms[info.name] = loc;
	}
	return { prog, uniforms };
}

async function loadRgbTexture(
	gl: WebGLRenderingContext,
	url: string,
	nearest = false,
): Promise<WebGLTexture> {
	const response = await fetch(url);
	if (!response.ok) throw new Error(`fixture texture fetch failed (${response.status}): ${url}`);
	const bitmap = await createImageBitmap(await response.blob(), {
		imageOrientation: 'flipY',
		colorSpaceConversion: 'none',
		premultiplyAlpha: 'none',
	});
	const texture = gl.createTexture();
	if (!texture) throw new Error('fixture texture creation failed');
	gl.bindTexture(gl.TEXTURE_2D, texture);
	gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
	gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
	gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
	gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
	gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, bitmap);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
	const filter = nearest ? gl.NEAREST : gl.LINEAR;
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
	bitmap.close();
	return texture;
}

function makeTarget(
	gl: WebGLRenderingContext,
	w: number,
	h: number,
): { texture: WebGLTexture; framebuffer: WebGLFramebuffer } {
	const texture = gl.createTexture();
	const framebuffer = gl.createFramebuffer();
	if (!texture || !framebuffer) throw new Error('fixture target creation failed');
	gl.bindTexture(gl.TEXTURE_2D, texture);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
	gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
	gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
	gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
	const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
	gl.bindFramebuffer(gl.FRAMEBUFFER, null);
	if (status !== gl.FRAMEBUFFER_COMPLETE) throw new Error('fixture FBO incomplete');
	return { texture, framebuffer };
}

export async function renderQaFixture(frameId: string): Promise<{
	dataUrl: string;
	width: number;
	height: number;
	glVersion: string;
}> {
	const qaResponse = await fetch(`${QA_BASE}zoom-qa.json`);
	if (!qaResponse.ok) throw new Error('Could not fetch QA JSON');
	const qa = (await qaResponse.json()) as QaDocument;
	const preset = qa.presets.find((candidate) => candidate.frameId === frameId);
	if (!preset) throw new Error(`Unknown QA frame ${frameId}`);
	const [w, h] = qa.resolution;

	const canvas = document.createElement('canvas');
	canvas.width = w;
	canvas.height = h;
	const gl = canvas.getContext('webgl', {
		alpha: false,
		depth: false,
		antialias: false,
		stencil: false,
		premultiplyAlpha: false,
		preserveDrawingBuffer: true,
	}) as WebGLRenderingContext | null;
	if (!gl) throw new Error('Fixture WebGL1 context unavailable');
	const buffer = gl.createBuffer();
	gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
	gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
	gl.enableVertexAttribArray(0);
	gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
	gl.disable(gl.DEPTH_TEST);
	gl.disable(gl.BLEND);

	const reliefPass = program(gl, zoomReliefSource, 'relief');
	const tidePass = program(gl, zoomTideSource, 'tide');
	const displayPass = program(gl, displaySource, 'display');
	const content = makeTarget(gl, w, h);
	const scene = makeTarget(gl, w, h);

	const textureUrls = new Map<string, string>();
	const collectTextures = (bindings: Record<string, unknown>) => {
		for (const value of Object.values(bindings)) {
			if (typeof value !== 'string' || !value.endsWith('.png')) continue;
			textureUrls.set(value, assetUrl(value));
		}
	};
	collectTextures(preset.relief);
	collectTextures(preset.tide);
	const textures = new Map<string, WebGLTexture>();
	for (const [name, url] of textureUrls) {
		textures.set(name, await loadRgbTexture(gl, url, name.includes('-index')));
	}

	const draw = () => gl.drawArrays(gl.TRIANGLES, 0, 3);
	const bindPass = (
		pass: { prog: WebGLProgram; uniforms: Record<string, WebGLUniformLocation> },
		bindings: Record<string, unknown>,
		special: Record<string, WebGLTexture>,
	): void => {
		gl.useProgram(pass.prog);
		let unit = 0;
		const assigned = new Map<WebGLTexture, number>();
		for (const [rawName, loc] of Object.entries(pass.uniforms)) {
			const name = rawName;
			if (rawName === 'u_resolution') {
				gl.uniform2f(loc, w, h);
				continue;
			}
			let value = bindings[name];
			if (name === 'u_content' || name === 'u_prior') value = 'pencil:object';
			if (name === 'u_time') value = qa.timeSeconds;
			if (name === 'u_mouse') {
				const pointer = preset.pointerTopLeftPx;
				gl.uniform2f(loc, pointer ? pointer[0] : -100, pointer ? h - pointer[1] : -100);
				continue;
			}
			if (typeof value === 'string') {
				let texture: WebGLTexture | undefined;
				if (value === 'pencil:object') texture = special[name];
				else texture = textures.get(value);
				if (!texture) throw new Error(`Fixture missing texture for ${name}: ${String(value)}`);
				let textureUnit = assigned.get(texture);
				if (textureUnit === undefined) {
					textureUnit = unit++;
					assigned.set(texture, textureUnit);
					gl.activeTexture(gl.TEXTURE0 + textureUnit);
					gl.bindTexture(gl.TEXTURE_2D, texture);
				}
				gl.uniform1i(loc, textureUnit);
				continue;
			}
			if (typeof value === 'number') {
				gl.uniform1f(loc, value);
				continue;
			}
			if (Array.isArray(value)) {
				if (value.length === 2) gl.uniform2f(loc, value[0], value[1]);
				else if (value.length === 4) gl.uniform4f(loc, value[0], value[1], value[2], value[3]);
				else throw new Error(`Fixture unsupported uniform array ${name}`);
				continue;
			}
			if (value === undefined) {
				// The approved relief shader may carry optional tall-viewport caps;
				// it is disabled at the 16:9 fixture resolution.
				if (name === 'u_caps') {
					gl.uniform1i(loc, 0);
					continue;
				}
				throw new Error(`Fixture missing binding for ${name}`);
			}
		}
	};

	gl.bindFramebuffer(gl.FRAMEBUFFER, content.framebuffer);
	gl.viewport(0, 0, w, h);
	bindPass(reliefPass, preset.relief, {});
	draw();
	gl.bindFramebuffer(gl.FRAMEBUFFER, scene.framebuffer);
	gl.viewport(0, 0, w, h);
	bindPass(tidePass, preset.tide, { u_content: content.texture, u_prior: content.texture });
	draw();
	gl.bindFramebuffer(gl.FRAMEBUFFER, null);
	gl.viewport(0, 0, w, h);
	gl.useProgram(displayPass.prog);
	gl.activeTexture(gl.TEXTURE0);
	gl.bindTexture(gl.TEXTURE_2D, scene.texture);
	gl.uniform1i(displayPass.uniforms.u_scene, 0);
	gl.uniform2f(displayPass.uniforms.u_resolution, w, h);
	gl.uniform4f(displayPass.uniforms.u_view, 0, 0, 1, 1);
	gl.uniform4f(displayPass.uniforms.u_home, 0, 0, 1, 1);
	draw();
	const error = gl.getError();
	if (error !== gl.NO_ERROR) throw new Error(`Fixture render GL error 0x${error.toString(16)}`);
	return {
		dataUrl: canvas.toDataURL('image/png'),
		width: w,
		height: h,
		glVersion: String(gl.getParameter(gl.VERSION)),
	};
}

function fitBigRectGl(width: number, height: number): [number, number, number, number] {
	const bigW = Math.max(1920, (960 * width) / height);
	const bigH = (bigW * height) / width;
	const left = 960 - bigW / 2;
	const top = 511.2 - bigH / 2;
	return [left, 960 - top - bigH, bigW, bigH];
}

export async function measureFitParity(
	width: number,
	height: number,
): Promise<{
	width: number;
	height: number;
	maxDiff: number;
	meanDiff: number;
	channelsWithin2: number;
	channels: number;
	glVersion: string;
}> {
	const canvas = document.createElement('canvas');
	canvas.width = width;
	canvas.height = height;
	const gl = canvas.getContext('webgl', {
		alpha: false,
		depth: false,
		antialias: false,
		stencil: false,
		premultiplyAlpha: false,
		preserveDrawingBuffer: true,
	}) as WebGLRenderingContext | null;
	if (!gl) throw new Error('Fit parity WebGL1 context unavailable');
	const buffer = gl.createBuffer();
	gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
	gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
	gl.enableVertexAttribArray(0);
	gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
	gl.disable(gl.DEPTH_TEST);
	gl.disable(gl.BLEND);

	const rRelief = program(gl, responsiveReliefSource, 'responsive relief');
	const rTide = program(gl, responsiveTideSource, 'responsive tide');
	const zRelief = program(gl, zoomReliefSource, 'zoom relief');
	const zTide = program(gl, zoomTideSource, 'zoom tide');
	const draw = () => gl.drawArrays(gl.TRIANGLES, 0, 3);
	const tex = async (file: string) => loadRgbTexture(gl, `/shaders/textures/${file}`);
	const overview = await tex('indonesia-big-2026-overview.png');
	const coverage = await tex('indonesia-big-2026-coverage-20.png');
	const index = await tex('indonesia-big-2026-index-20.png');
	const boundaries = await tex('indonesia-big-2026-boundaries-20.png');
	const wings = await tex('indonesia-big-2026-ultrawide-context.png');

	const bindUnit = (unit: number, texture: WebGLTexture) => {
		gl.activeTexture(gl.TEXTURE0 + unit);
		gl.bindTexture(gl.TEXTURE_2D, texture);
	};
	const render = (
		reliefPass: { prog: WebGLProgram; uniforms: Record<string, WebGLUniformLocation> },
		tidePass: { prog: WebGLProgram; uniforms: Record<string, WebGLUniformLocation> },
		zoom: boolean,
	): Uint8Array => {
		const content = makeTarget(gl, width, height);
		const scene = makeTarget(gl, width, height);
		const viewGl = fitBigRectGl(width, height);
		const homeGl: [number, number, number, number] = [0, -127.2, 1920, 1152];
		gl.bindFramebuffer(gl.FRAMEBUFFER, content.framebuffer);
		gl.viewport(0, 0, width, height);
		gl.useProgram(reliefPass.prog);
		const ru = reliefPass.uniforms;
		bindUnit(0, overview);
		bindUnit(1, coverage);
		bindUnit(2, wings);
		gl.uniform1i(ru.u_overview, 0);
		gl.uniform1i(ru.u_coverage, 1);
		gl.uniform1i(ru.u_wings, 2);
		gl.uniform2f(ru.u_resolution, width, height);
		gl.uniform1f(ru.u_context, 1);
		gl.uniform1f(ru.u_angle, 0.62);
		gl.uniform1f(ru.u_azimuth, 155.77);
		gl.uniform1f(ru.u_detail, 1.1);
		if (zoom) {
			bindUnit(3, boundaries);
			bindUnit(4, overview);
			bindUnit(5, wings);
			gl.uniform1i(ru.u_shore, 3);
			gl.uniform1i(ru.u_terrain, 4);
			if (ru.u_caps) gl.uniform1i(ru.u_caps, 5);
			gl.uniform4f(ru.u_view, ...viewGl);
			gl.uniform4f(ru.u_atlas, ...homeGl);
			gl.uniform4f(ru.u_crop, ...homeGl);
			gl.uniform1f(ru.u_zoom, 1);
			gl.uniform1f(ru.u_factor, 1);
			gl.uniform1f(ru.u_step, 1);
			gl.uniform1f(ru.u_definition, 0);
		}
		draw();
		gl.bindFramebuffer(gl.FRAMEBUFFER, scene.framebuffer);
		gl.viewport(0, 0, width, height);
		gl.useProgram(tidePass.prog);
		const tu = tidePass.uniforms;
		bindUnit(0, content.texture);
		bindUnit(1, index);
		bindUnit(2, boundaries);
		gl.uniform1i(tu.u_content, 0);
		gl.uniform1i(tu.u_index, 1);
		gl.uniform1i(tu.u_shore, 2);
		gl.uniform2f(tu.u_resolution, width, height);
		gl.uniform1f(tu.u_time, 1.78);
		gl.uniform2f(tu.u_mouse, -100, -100);
		gl.uniform1f(tu.u_region, 0);
		gl.uniform1f(tu.u_island, 0);
		gl.uniform1f(tu.u_reveal, 0);
		gl.uniform1f(tu.u_amount, 0);
		if (zoom) {
			bindUnit(3, content.texture);
			gl.uniform1i(tu.u_prior, 3);
			gl.uniform4f(tu.u_view, ...viewGl);
			gl.uniform4f(tu.u_atlas, ...homeGl);
			gl.uniform4f(tu.u_priorView, ...viewGl);
			gl.uniform1f(tu.u_zoom, 1);
			gl.uniform1f(tu.u_factor, 1);
			gl.uniform2f(tu.u_size, 3840, 2304);
			gl.uniform1f(tu.u_resolve, 1);
			gl.uniform2f(tu.u_old, 0, 0);
			gl.uniform1f(tu.u_blend, 1);
			gl.uniform1f(tu.u_still, 1.78);
		}
		draw();
		const out = new Uint8Array(width * height * 4);
		gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, out);
		gl.deleteFramebuffer(content.framebuffer);
		gl.deleteTexture(content.texture);
		gl.deleteFramebuffer(scene.framebuffer);
		gl.deleteTexture(scene.texture);
		return out;
	};
	const responsive = render(rRelief, rTide, false);
	const zoom = render(zRelief, zTide, true);
	let maxDiff = 0;
	let sumDiff = 0;
	let channelsWithin2 = 0;
	const channels = width * height * 3;
	for (let i = 0; i < width * height; i++) {
		const o = i * 4;
		for (let c = 0; c < 3; c++) {
			const d = Math.abs(responsive[o + c] - zoom[o + c]);
			if (d > maxDiff) maxDiff = d;
			sumDiff += d;
			if (d <= 2) channelsWithin2++;
		}
	}
	const glVersion = String(gl.getParameter(gl.VERSION));
	gl.getExtension('WEBGL_lose_context')?.loseContext();
	return {
		width,
		height,
		maxDiff,
		meanDiff: sumDiff / channels,
		channelsWithin2,
		channels,
		glVersion,
	};
}
