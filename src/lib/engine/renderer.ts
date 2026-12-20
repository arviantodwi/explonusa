import reliefSource from './shaders/indonesia-big-2026-responsive-relief.glsl?raw';
import tideSource from './shaders/indonesia-big-2026-responsive-tide.glsl?raw';
import displaySource from './shaders/display.glsl?raw';
import type { Rect, RegionHit } from './camera';

export const INDEX_WIDTH = 3840;
export const INDEX_HEIGHT = 2304;
export const MAX_BUFFER_EDGE = 3840;
export const MAX_BUFFER_PIXELS = 3840 * 2160;
const INDEX_SCALE_X = INDEX_WIDTH / 1600;
const INDEX_SCALE_Y = INDEX_HEIGHT / 960;

const VERTEX_SOURCE = 'attribute vec2 pos; void main(){gl_Position=vec4(pos,0.,1.);}';

export interface SceneUniforms {
	region: number;
	island: number;
	reveal: number;
	amount: number;
	time: number;
	mouseX: number;
	mouseY: number;
}

export interface PickReadResult {
	ok: boolean;
	hit: RegionHit | null;
}

interface Pipeline {
	program: WebGLProgram;
	uniforms: Record<string, WebGLUniformLocation>;
}

interface Target {
	texture: WebGLTexture;
	framebuffer: WebGLFramebuffer;
}

type GL = WebGL2RenderingContext;

const TEXTURE_NAMES = {
	overview: 'indonesia-big-2026-overview.png',
	coverage: 'indonesia-big-2026-coverage-20.png',
	index: 'indonesia-big-2026-index-20.png',
	boundaries: 'indonesia-big-2026-boundaries-20.png',
	wings: 'indonesia-big-2026-ultrawide-context.png',
} as const;

export class ReliefRenderer {
	readonly isWebGL2: boolean;
	readonly isSoftware: boolean;
	/** Longest drawing-buffer edge this context can render, capped at 3840. */
	readonly maxBufferEdge: number;
	private gl: GL;
	private canvas: HTMLCanvasElement;
	private assetBase: string;
	private vertexBuffer: WebGLBuffer | null = null;
	private relief: Pipeline | null = null;
	private tide: Pipeline | null = null;
	private display: Pipeline | null = null;
	private textures: {
		overview: WebGLTexture;
		coverage: WebGLTexture;
		index: WebGLTexture;
		boundaries: WebGLTexture;
		wings: WebGLTexture;
	} | null = null;
	private content: Target | null = null;
	private scene: Target | null = null;
	private targetWidth = 0;
	private targetHeight = 0;
	private pickFramebuffer: WebGLFramebuffer | null = null;
	private pickPixel = new Uint8Array(4);
	private indexReadbackOk = true;
	private disposed = false;
	private passDirty = true;

	private constructor(
		canvas: HTMLCanvasElement,
		gl: GL,
		isWebGL2: boolean,
		isSoftware: boolean,
		assetBase: string,
	) {
		this.canvas = canvas;
		this.gl = gl;
		this.isWebGL2 = isWebGL2;
		this.isSoftware = isSoftware;
		this.assetBase = assetBase.replace(/\/+$/, '');
		const maxTexture = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE) || MAX_BUFFER_EDGE);
		const viewportDims = gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array | number[] | null;
		const maxViewportWidth = Number(viewportDims?.[0] || MAX_BUFFER_EDGE);
		const maxViewportHeight = Number(viewportDims?.[1] || MAX_BUFFER_EDGE);
		const maxViewport = Math.max(1, Math.min(maxViewportWidth, maxViewportHeight));
		this.maxBufferEdge = Math.max(1, Math.min(MAX_BUFFER_EDGE, maxTexture, maxViewport));
	}

	static async create(canvas: HTMLCanvasElement, assetBase: string): Promise<ReliefRenderer> {
		const attrs: WebGLContextAttributes = {
			alpha: false,
			depth: false,
			stencil: false,
			antialias: false,
			premultipliedAlpha: false,
			preserveDrawingBuffer: true,
			powerPreference: 'high-performance',
		};
		let gl: GL | null = null;
		let isWebGL2 = false;
		try {
			gl = canvas.getContext('webgl2', attrs) as GL | null;
			isWebGL2 = Boolean(gl);
		} catch {
			gl = null;
		}
		if (!gl) {
			try {
				gl = canvas.getContext('webgl', attrs) as unknown as GL | null;
			} catch {
				gl = null;
			}
		}
		if (!gl) throw new Error('WebGL is not available in this browser.');

		const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
		const rendererName = debugInfo
			? String(gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL))
			: String(gl.getParameter(gl.RENDERER));
		const isSoftware = /swiftshader|llvmpipe|software/i.test(rendererName);
		const renderer = new ReliefRenderer(canvas, gl, isWebGL2, isSoftware, assetBase);
		await renderer.initialise();
		return renderer;
	}

	private compile(type: number, source: string, label: string): WebGLShader {
		const gl = this.gl;
		const shader = gl.createShader(type);
		if (!shader) throw new Error(`Could not create ${label} shader`);
		gl.shaderSource(shader, source);
		gl.compileShader(shader);
		if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
			const log = gl.getShaderInfoLog(shader) ?? 'unknown shader compile error';
			gl.deleteShader(shader);
			throw new Error(`${label} shader failed to compile: ${log}`);
		}
		return shader;
	}

	private pipeline(fragmentSource: string, label: string): Pipeline {
		const gl = this.gl;
		const vertex = this.compile(gl.VERTEX_SHADER, VERTEX_SOURCE, `${label} vertex`);
		const fragment = this.compile(gl.FRAGMENT_SHADER, fragmentSource, `${label} fragment`);
		const program = gl.createProgram();
		if (!program) throw new Error(`Could not create ${label} program`);
		gl.attachShader(program, vertex);
		gl.attachShader(program, fragment);
		gl.bindAttribLocation(program, 0, 'pos');
		gl.linkProgram(program);
		gl.deleteShader(vertex);
		gl.deleteShader(fragment);
		if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
			const log = gl.getProgramInfoLog(program) ?? 'unknown link error';
			gl.deleteProgram(program);
			throw new Error(`${label} program failed to link: ${log}`);
		}
		const uniforms: Record<string, WebGLUniformLocation> = {};
		const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number;
		for (let i = 0; i < count; i++) {
			const info = gl.getActiveUniform(program, i);
			if (!info) continue;
			const name = info.name;
			if (!name.startsWith('u_')) continue;
			const location = gl.getUniformLocation(program, name);
			if (location) uniforms[name.slice(2)] = location;
		}
		return { program, uniforms };
	}

	private async loadTexture(url: string, mipmap: boolean): Promise<WebGLTexture> {
		const gl = this.gl;
		const response = await fetch(url);
		if (!response.ok) throw new Error(`Texture request failed (${response.status}): ${url}`);
		const blob = await response.blob();
		let source: TexImageSource;
		let bitmap: ImageBitmap | null = null;
		let objectUrl: string | null = null;
		let imageUploaded = false;
		try {
			bitmap = await createImageBitmap(blob, {
				imageOrientation: 'flipY',
				colorSpaceConversion: 'none',
				premultiplyAlpha: 'none',
			});
			source = bitmap;
		} catch {
			objectUrl = URL.createObjectURL(blob);
			const image = new Image();
			image.decoding = 'async';
			await new Promise<void>((resolve, reject) => {
				image.onload = () => resolve();
				image.onerror = () => reject(new Error(`Could not decode image: ${url}`));
				image.src = objectUrl as string;
			});
			source = image;
			imageUploaded = true;
		}

		const texture = gl.createTexture();
		if (!texture) throw new Error('Could not create texture');
		try {
			gl.activeTexture(gl.TEXTURE0);
			gl.bindTexture(gl.TEXTURE_2D, texture);
			gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, imageUploaded);
			gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
			gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
			gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
			gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
			const supportsMipmap = mipmap && this.isWebGL2;
			if (supportsMipmap) {
				gl.generateMipmap(gl.TEXTURE_2D);
				gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
			} else {
				gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
			}
			if (gl.getError() !== gl.NO_ERROR) throw new Error(`Uploading texture failed: ${url}`);
		} finally {
			gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
			if (bitmap) bitmap.close();
			if (objectUrl) URL.revokeObjectURL(objectUrl);
		}
		return texture;
	}

	private createTarget(width: number, height: number): Target {
		const gl = this.gl;
		const texture = gl.createTexture();
		const framebuffer = gl.createFramebuffer();
		if (!texture || !framebuffer) throw new Error('Could not create render target');
		gl.bindTexture(gl.TEXTURE_2D, texture);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
		gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
		gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
		const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		if (status !== gl.FRAMEBUFFER_COMPLETE) {
			gl.deleteFramebuffer(framebuffer);
			gl.deleteTexture(texture);
			throw new Error(`Render target incomplete (0x${status.toString(16)})`);
		}
		return { texture, framebuffer };
	}

	private deleteTarget(target: Target | null): void {
		if (!target) return;
		this.gl.deleteTexture(target.texture);
		this.gl.deleteFramebuffer(target.framebuffer);
	}

	private async initialise(): Promise<void> {
		const gl = this.gl;
		this.vertexBuffer = gl.createBuffer();
		gl.bindBuffer(gl.ARRAY_BUFFER, this.vertexBuffer);
		gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
		gl.enableVertexAttribArray(0);
		gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
		gl.disable(gl.DEPTH_TEST);
		gl.disable(gl.BLEND);

		this.relief = this.pipeline(reliefSource, 'responsive moonlit relief');
		this.tide = this.pipeline(tideSource, 'responsive moon tide');
		this.display = this.pipeline(displaySource, 'display');

		const makeUrl = (file: string) => `${this.assetBase}/${file}`;
		const [overview, coverage, index, boundaries, wings] = await Promise.all([
			this.loadTexture(makeUrl(TEXTURE_NAMES.overview), false),
			this.loadTexture(makeUrl(TEXTURE_NAMES.coverage), true),
			this.loadTexture(makeUrl(TEXTURE_NAMES.index), false),
			this.loadTexture(makeUrl(TEXTURE_NAMES.boundaries), false),
			this.loadTexture(makeUrl(TEXTURE_NAMES.wings), false),
		]);
		if (this.disposed) {
			gl.deleteTexture(overview);
			gl.deleteTexture(coverage);
			gl.deleteTexture(index);
			gl.deleteTexture(boundaries);
			gl.deleteTexture(wings);
			return;
		}
		this.textures = { overview, coverage, index, boundaries, wings };
		this.pickFramebuffer = gl.createFramebuffer();
		this.passDirty = true;
	}

	/** Resize the pass-1/pass-2 render targets. Returns true when the targets were recreated. */
	setTargetSize(width: number, height: number): boolean {
		const w = Math.max(1, Math.round(width));
		const h = Math.max(1, Math.round(height));
		if (this.content && this.scene && this.targetWidth === w && this.targetHeight === h) {
			return false;
		}
		this.deleteTarget(this.content);
		this.deleteTarget(this.scene);
		this.content = null;
		this.scene = null;
		this.content = this.createTarget(w, h);
		this.scene = this.createTarget(w, h);
		this.targetWidth = w;
		this.targetHeight = h;
		this.passDirty = true;
		return true;
	}

	get passWidth(): number {
		return this.targetWidth;
	}

	get passHeight(): number {
		return this.targetHeight;
	}

	private bindTexture(unit: number, texture: WebGLTexture | null): void {
		const gl = this.gl;
		gl.activeTexture(gl.TEXTURE0 + unit);
		gl.bindTexture(gl.TEXTURE_2D, texture);
	}

	private use(pipeline: Pipeline): Record<string, WebGLUniformLocation> {
		this.gl.useProgram(pipeline.program);
		return pipeline.uniforms;
	}

	private uniform1f(u: Record<string, WebGLUniformLocation>, key: string, value: number): void {
		const loc = u[key];
		if (loc) this.gl.uniform1f(loc, value);
	}

	private uniform2f(
		u: Record<string, WebGLUniformLocation>,
		key: string,
		x: number,
		y: number,
	): void {
		const loc = u[key];
		if (loc) this.gl.uniform2f(loc, x, y);
	}

	private uniform4f(
		u: Record<string, WebGLUniformLocation>,
		key: string,
		x: number,
		y: number,
		z: number,
		w: number,
	): void {
		const loc = u[key];
		if (loc) this.gl.uniform4f(loc, x, y, z, w);
	}

	private uniform1i(u: Record<string, WebGLUniformLocation>, key: string, value: number): void {
		const loc = u[key];
		if (loc) this.gl.uniform1i(loc, value);
	}

	private drawTriangle(): void {
		this.gl.drawArrays(this.gl.TRIANGLES, 0, 3);
	}

	renderRelief(): void {
		if (
			!this.textures ||
			!this.content ||
			!this.relief ||
			!this.targetWidth ||
			!this.targetHeight
		) {
			return;
		}
		const gl = this.gl;
		gl.bindFramebuffer(gl.FRAMEBUFFER, this.content.framebuffer);
		gl.viewport(0, 0, this.targetWidth, this.targetHeight);
		const u = this.use(this.relief);
		this.bindTexture(0, this.textures.overview);
		this.bindTexture(1, this.textures.coverage);
		this.bindTexture(2, this.textures.wings);
		this.uniform1i(u, 'overview', 0);
		this.uniform1i(u, 'coverage', 1);
		this.uniform1i(u, 'wings', 2);
		this.uniform2f(u, 'resolution', this.targetWidth, this.targetHeight);
		this.uniform1f(u, 'context', 1);
		this.uniform1f(u, 'angle', 0.62);
		this.uniform1f(u, 'azimuth', 155.77);
		this.uniform1f(u, 'detail', 1.1);
		this.drawTriangle();
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		this.passDirty = false;
	}

	renderTide(scene: SceneUniforms): void {
		if (!this.textures || !this.content || !this.scene || !this.tide) return;
		if (this.passDirty) this.renderRelief();
		if (!this.textures || !this.content || !this.scene || !this.tide) return;
		const gl = this.gl;
		gl.bindFramebuffer(gl.FRAMEBUFFER, this.scene.framebuffer);
		gl.viewport(0, 0, this.targetWidth, this.targetHeight);
		const u = this.use(this.tide);
		this.bindTexture(0, this.content.texture);
		this.bindTexture(1, this.textures.index);
		this.bindTexture(2, this.textures.boundaries);
		this.uniform1i(u, 'content', 0);
		this.uniform1i(u, 'index', 1);
		this.uniform1i(u, 'shore', 2);
		this.uniform2f(u, 'resolution', this.targetWidth, this.targetHeight);
		this.uniform1f(u, 'time', scene.time);
		this.uniform2f(u, 'mouse', scene.mouseX, scene.mouseY);
		this.uniform1f(u, 'region', scene.region);
		this.uniform1f(u, 'island', scene.island);
		this.uniform1f(u, 'reveal', scene.reveal);
		this.uniform1f(u, 'amount', scene.amount);
		this.drawTriangle();
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
	}

	present(viewRect: Rect, homeRect: Rect, width: number, height: number): void {
		if (!this.scene || !this.display || this.passDirty) return;
		const gl = this.gl;
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		gl.viewport(0, 0, width, height);
		const u = this.use(this.display);
		this.bindTexture(0, this.scene.texture);
		this.uniform1i(u, 'scene', 0);
		this.uniform2f(u, 'resolution', width, height);
		this.uniform4f(u, 'view', viewRect[0], viewRect[1], viewRect[2], viewRect[3]);
		this.uniform4f(u, 'home', homeRect[0], homeRect[1], homeRect[2], homeRect[3]);
		this.drawTriangle();
	}

	readIndex(worldX: number, worldY: number): PickReadResult {
		const gl = this.gl;
		if (!this.textures || !this.pickFramebuffer || !this.indexReadbackOk) {
			return { ok: false, hit: null };
		}
		const col = Math.floor(worldX * INDEX_SCALE_X);
		const rowFromTop = Math.floor(worldY * INDEX_SCALE_Y);
		if (col < 0 || col >= INDEX_WIDTH || rowFromTop < 0 || rowFromTop >= INDEX_HEIGHT) {
			return { ok: true, hit: null };
		}
		gl.getError();
		gl.bindFramebuffer(gl.FRAMEBUFFER, this.pickFramebuffer);
		gl.framebufferTexture2D(
			gl.FRAMEBUFFER,
			gl.COLOR_ATTACHMENT0,
			gl.TEXTURE_2D,
			this.textures.index,
			0,
		);
		const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
		if (status !== gl.FRAMEBUFFER_COMPLETE) {
			gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			this.indexReadbackOk = false;
			return { ok: false, hit: null };
		}
		gl.pixelStorei(gl.PACK_ALIGNMENT, 1);
		const glY = INDEX_HEIGHT - 1 - rowFromTop;
		gl.readPixels(col, glY, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, this.pickPixel);
		const error = gl.getError();
		gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		if (error !== gl.NO_ERROR) {
			this.indexReadbackOk = false;
			return { ok: false, hit: null };
		}
		const key = this.pickPixel[0] + 256 * this.pickPixel[1] + 65536 * this.pickPixel[2];
		const island = Math.floor((key + 16) / 576);
		const regionId = key - 576 * island;
		if (key === 0 || regionId < 1 || regionId > 514 || island < 1) {
			return { ok: true, hit: null };
		}
		return { ok: true, hit: { regionId, island } };
	}

	/** Debug helper for verification: reads raw RGB at a world position. */
	readIndexKey(worldX: number, worldY: number): [number, number, number] | null {
		const gl = this.gl;
		if (!this.textures || !this.pickFramebuffer) return null;
		const col = Math.floor(worldX * INDEX_SCALE_X);
		const rowFromTop = Math.floor(worldY * INDEX_SCALE_Y);
		if (col < 0 || col >= INDEX_WIDTH || rowFromTop < 0 || rowFromTop >= INDEX_HEIGHT) return null;
		gl.bindFramebuffer(gl.FRAMEBUFFER, this.pickFramebuffer);
		gl.framebufferTexture2D(
			gl.FRAMEBUFFER,
			gl.COLOR_ATTACHMENT0,
			gl.TEXTURE_2D,
			this.textures.index,
			0,
		);
		gl.readPixels(
			col,
			INDEX_HEIGHT - 1 - rowFromTop,
			1,
			1,
			gl.RGBA,
			gl.UNSIGNED_BYTE,
			this.pickPixel,
		);
		gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		return [this.pickPixel[0], this.pickPixel[1], this.pickPixel[2]];
	}

	dispose(): void {
		if (this.disposed) return;
		this.disposed = true;
		const gl = this.gl;
		this.deleteTarget(this.content);
		this.deleteTarget(this.scene);
		if (this.pickFramebuffer) gl.deleteFramebuffer(this.pickFramebuffer);
		if (this.textures) {
			Object.values(this.textures).forEach((texture) => gl.deleteTexture(texture));
		}
		[this.relief, this.tide, this.display].forEach((pipeline) => {
			if (pipeline) gl.deleteProgram(pipeline.program);
		});
		if (this.vertexBuffer) gl.deleteBuffer(this.vertexBuffer);
		this.textures = null;
		this.content = null;
		this.scene = null;
		this.pickFramebuffer = null;
		gl.getExtension('WEBGL_lose_context')?.loseContext();
	}
}
