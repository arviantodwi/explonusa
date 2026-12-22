import reliefSource from './shaders/indonesia-big-2026-responsive-relief.glsl?raw';
import tideSource from './shaders/indonesia-big-2026-responsive-tide.glsl?raw';
import zoomReliefSource from './shaders/indonesia-big-2026-zoom-relief.glsl?raw';
import zoomTideSource from './shaders/indonesia-big-2026-zoom-tide.glsl?raw';
import displaySource from './shaders/display.glsl?raw';
import type { Rect, RegionHit } from './camera';
import { intersectRects } from './big-world';
import { ISLAND_HEIGHT, ISLAND_WIDTH, regionalTideSource, writeMembership } from './regional-tide';
import { coastalReliefSource, coastalTideSource, fixedZoomTide } from './zoom-coast';

export const MAX_BUFFER_EDGE = 3840;
export const MAX_BUFFER_PIXELS = 3840 * 2160;

const VERTEX_SOURCE = 'attribute vec2 pos; void main(){gl_Position=vec4(pos,0.,1.);}';

export interface SceneUniforms {
	region: number;
	oldRegion: number;
	island: number;
	reveal: number;
	amount: number;
	time: number;
	mouseX: number;
	mouseY: number;
}

export interface ZoomReliefTerrainLayer {
	kind: 'overview' | 'mid' | 'local';
	revision: number;
	cropGl: Rect;
	step: number;
	definition: number;
	/** Optional world GL rect; pixels outside view ∩ clipGl are scissored out. */
	clipGl?: Rect;
}

export interface ShoreField {
	revision: number;
	rectGl: Rect;
	w: number;
	h: number;
	z: number;
}

export interface ZoomCoast {
	home: ShoreField | null;
	retained: ShoreField | null;
	incoming: ShoreField | null;
	/** Geometry only, for a strip handed to a third crop during a fade. */
	retired: ShoreField | null;
	arrival: number;
}

export interface ZoomReliefState {
	viewGl: Rect;
	zoom: number;
	coast: ZoomCoast;
	terrains: ZoomReliefTerrainLayer[];
}

export interface ZoomTideState extends SceneUniforms {
	viewGl: Rect;
	zoom: number;
	coast: ZoomCoast;
	oldIsland: number;
	blend: number;
	still: number;
	priorViewGl: Rect;
	/** World-space overlap that already had detailed terrain before this fade. */
	retainedGl?: Rect;
	resolve: number;
	usePrior: boolean;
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
	midRelief: 'indonesia-big-2026-mid-relief.png',
	verticalContext: 'indonesia-big-2026-vertical-context.png',
} as const;

function flipRowsRGB(data: Uint8Array, w: number, h: number): Uint8Array {
	const row = w * 3;
	const out = new Uint8Array(data.length);
	for (let y = 0; y < h; y++) {
		const src = y * row;
		const dst = (h - 1 - y) * row;
		out.set(data.subarray(src, src + row), dst);
	}
	return out;
}

export class ReliefRenderer {
	readonly isWebGL2: boolean;
	readonly isSoftware: boolean;
	/** Longest drawing-buffer edge this context can render, capped at 3840. */
	readonly maxBufferEdge: number;
	/** Largest edge accepted for a raw worker field texture. */
	readonly maxFieldEdge: number;
	private gl: GL;
	private canvas: HTMLCanvasElement;
	private assetBase: string;
	private vertexBuffer: WebGLBuffer | null = null;
	private relief: Pipeline | null = null;
	private tide: Pipeline | null = null;
	private zoomRelief: Pipeline | null = null;
	private zoomTide: Pipeline | null = null;
	private overlapTide: Pipeline | null = null;
	private display: Pipeline | null = null;
	private textures: {
		overview: WebGLTexture;
		coverage: WebGLTexture;
		index: WebGLTexture;
		boundaries: WebGLTexture;
		wings: WebGLTexture;
		members: WebGLTexture;
	} | null = null;
	private membership = new Uint8Array(ISLAND_WIDTH * ISLAND_HEIGHT * 4);
	private memberRegion = 0;
	private previousMemberRegion = 0;
	private verticalContext: WebGLTexture | null = null;
	private midRelief: WebGLTexture | null = null;
	private midFailure: Error | null = null;
	private midPromise: Promise<void> | null = null;
	private workerFields = new Map<
		number,
		{
			w: number;
			h: number;
			index: WebGLTexture;
			shore: WebGLTexture;
		}
	>();
	private localTerrain: {
		revision: number;
		w: number;
		h: number;
		texture: WebGLTexture;
	} | null = null;
	private content: Target | null = null;
	private scene: Target | null = null;
	private prior: Target | null = null;
	private targetWidth = 0;
	private targetHeight = 0;
	private pickFramebuffer: WebGLFramebuffer | null = null;
	private pickPixel = new Uint8Array(4);
	private indexReadbackOk = true;
	private readonly requests = new AbortController();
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
		this.maxFieldEdge = Math.max(240, Math.min(2640, maxTexture));
	}

	// Publish the instance before loading so context loss can cancel this exact attempt.
	static create(canvas: HTMLCanvasElement, assetBase: string): ReliefRenderer {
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
		return new ReliefRenderer(canvas, gl, isWebGL2, isSoftware, assetBase);
	}

	isContextLost(): boolean {
		return this.gl.isContextLost();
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
		const { signal } = this.requests;
		const response = await fetch(url, { signal });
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

		try {
			// Image decoding can outlive a lost context, even with an aborted fetch.
			signal.throwIfAborted();
			const texture = gl.createTexture();
			if (!texture) throw new Error('Could not create texture');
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
			return texture;
		} finally {
			if (!signal.aborted) gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
			if (bitmap) bitmap.close();
			if (objectUrl) URL.revokeObjectURL(objectUrl);
		}
	}

	private uploadRawRGB(data: Uint8Array, w: number, h: number, nearest: boolean): WebGLTexture {
		const gl = this.gl;
		const flipped = flipRowsRGB(data, w, h);
		const texture = gl.createTexture();
		if (!texture) throw new Error('Could not create data texture');
		try {
			gl.activeTexture(gl.TEXTURE0);
			gl.bindTexture(gl.TEXTURE_2D, texture);
			gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
			gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
			gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
			gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
			gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, w, h, 0, gl.RGB, gl.UNSIGNED_BYTE, flipped);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
			const filter = nearest ? gl.NEAREST : gl.LINEAR;
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
			if (gl.getError() !== gl.NO_ERROR) throw new Error('Raw RGB texture upload failed');
		} catch (error) {
			gl.deleteTexture(texture);
			throw error;
		} finally {
			gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
		}
		return texture;
	}

	private createMembershipTexture(): WebGLTexture {
		const gl = this.gl;
		const texture = gl.createTexture();
		if (!texture) throw new Error('Could not create island membership texture');
		this.bindTexture(4, texture);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
		gl.texImage2D(
			gl.TEXTURE_2D,
			0,
			gl.RGBA,
			ISLAND_WIDTH,
			ISLAND_HEIGHT,
			0,
			gl.RGBA,
			gl.UNSIGNED_BYTE,
			null,
		);
		return texture;
	}

	private bindMembership(u: Pipeline['uniforms'], { region, oldRegion }: SceneUniforms): void {
		if (!this.textures) return;
		this.bindTexture(4, this.textures.members);
		this.uniform1i(u, 'members', 4);
		if (this.memberRegion === region && this.previousMemberRegion === oldRegion) return;
		writeMembership(this.membership, region, oldRegion);
		const gl = this.gl;
		gl.texSubImage2D(
			gl.TEXTURE_2D,
			0,
			0,
			0,
			ISLAND_WIDTH,
			ISLAND_HEIGHT,
			gl.RGBA,
			gl.UNSIGNED_BYTE,
			this.membership,
		);
		this.memberRegion = region;
		this.previousMemberRegion = oldRegion;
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

	async initialise(): Promise<void> {
		const gl = this.gl;
		this.vertexBuffer = gl.createBuffer();
		gl.bindBuffer(gl.ARRAY_BUFFER, this.vertexBuffer);
		gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
		gl.enableVertexAttribArray(0);
		gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
		gl.disable(gl.DEPTH_TEST);
		gl.disable(gl.BLEND);

		this.relief = this.pipeline(reliefSource, 'responsive moonlit relief');
		this.tide = this.pipeline(regionalTideSource(tideSource, false), 'responsive moon tide');
		this.zoomRelief = this.pipeline(coastalReliefSource(zoomReliefSource), 'zoom moonlit relief');
		const zoomTide = fixedZoomTide(regionalTideSource(zoomTideSource, true));
		this.zoomTide = this.pipeline(zoomTide, 'zoom moon tide');
		this.overlapTide = this.pipeline(coastalTideSource(zoomTide), 'overlapping zoom tide');
		this.display = this.pipeline(displaySource, 'display');

		const makeUrl = (file: string) => `${this.assetBase}/${file}`;
		const [overview, coverage, index, boundaries, wings] = await Promise.all([
			this.loadTexture(makeUrl(TEXTURE_NAMES.overview), false),
			this.loadTexture(makeUrl(TEXTURE_NAMES.coverage), true),
			this.loadTexture(makeUrl(TEXTURE_NAMES.index), false),
			this.loadTexture(makeUrl(TEXTURE_NAMES.boundaries), false),
			this.loadTexture(makeUrl(TEXTURE_NAMES.wings), false),
		]);
		this.requests.signal.throwIfAborted();
		this.textures = {
			overview,
			coverage,
			index,
			boundaries,
			wings,
			members: this.createMembershipTexture(),
		};
		this.pickFramebuffer = gl.createFramebuffer();
		// Optional tall-viewport context texture shipped by the approved relief
		// shaders; older shader snapshots without u_caps simply ignore it.
		try {
			if (this.relief?.uniforms.caps || this.zoomRelief?.uniforms.caps) {
				this.verticalContext = await this.loadTexture(
					makeUrl(TEXTURE_NAMES.verticalContext),
					false,
				);
			}
		} catch {
			this.verticalContext = null;
		}
		this.passDirty = true;
	}

	/** Lazy-load the z7 mid-relief bake on the first zoom above 1.12x. */
	ensureMidRelief(): Promise<void> {
		if (this.midRelief) return Promise.resolve();
		if (this.midFailure) return Promise.reject(this.midFailure);
		if (this.midPromise) return this.midPromise;
		this.midPromise = this.loadTexture(`${this.assetBase}/${TEXTURE_NAMES.midRelief}`, false).then(
			(texture) => {
				this.requests.signal.throwIfAborted();
				this.midRelief = texture;
			},
		);
		this.midPromise.catch((error) => {
			this.midFailure = error instanceof Error ? error : new Error(String(error));
		});
		return this.midPromise;
	}

	hasMidRelief(): boolean {
		return this.midRelief !== null;
	}

	/** Upload one consistent worker index/shore revision. */
	attachField(
		revision: number,
		w: number,
		h: number,
		ids: Uint8Array,
		dist: Uint8Array,
		retain: number,
	): void {
		this.retainField(retain);
		const index = this.uploadRawRGB(ids, w, h, true);
		try {
			const shore = this.uploadRawRGB(dist, w, h, false);
			this.workerFields.set(revision, { w, h, index, shore });
		} catch (error) {
			this.gl.deleteTexture(index);
			throw error;
		}
	}

	retainField(revision: number): void {
		for (const [id, field] of this.workerFields) {
			if (id === revision) continue;
			this.gl.deleteTexture(field.index);
			this.gl.deleteTexture(field.shore);
			this.workerFields.delete(id);
		}
	}

	/** Upload a streamed local DEM heightmap (row 0 north). */
	attachLocalTerrain(revision: number, w: number, h: number, heightmap: Uint8Array): void {
		const texture = this.uploadRawRGB(heightmap, w, h, false);
		if (this.localTerrain) this.gl.deleteTexture(this.localTerrain.texture);
		this.localTerrain = { revision, w, h, texture };
	}

	setTargetSize(width: number, height: number): boolean {
		const w = Math.max(1, Math.round(width));
		const h = Math.max(1, Math.round(height));
		if (this.content && this.scene && this.targetWidth === w && this.targetHeight === h) {
			return false;
		}
		this.deleteTarget(this.content);
		this.deleteTarget(this.scene);
		this.deleteTarget(this.prior);
		this.content = null;
		this.scene = null;
		this.prior = null;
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

	get hasPrior(): boolean {
		return this.prior !== null;
	}

	/** Snapshot the current relief base into the prior target before a DEM change. */
	copyContentToPrior(): boolean {
		if (!this.content || !this.targetWidth || !this.targetHeight) return false;
		const gl = this.gl;
		if (!this.prior) this.prior = this.createTarget(this.targetWidth, this.targetHeight);
		gl.bindFramebuffer(gl.FRAMEBUFFER, this.content.framebuffer);
		gl.bindTexture(gl.TEXTURE_2D, this.prior.texture);
		gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 0, 0, this.targetWidth, this.targetHeight);
		const error = gl.getError();
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		if (error !== gl.NO_ERROR) {
			this.deleteTarget(this.prior);
			this.prior = null;
			return false;
		}
		return true;
	}

	clearPrior(): void {
		this.deleteTarget(this.prior);
		this.prior = null;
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

	/**
	 * Convert a world GL clip rect into framebuffer pixel scissor bounds for
	 * view ∩ clipGl (floor/ceil, clamped to the target). `null` means no clip,
	 * `'empty'` means the scissored layer covers no pixels and is skipped.
	 */
	private scissorForClip(
		viewGl: Rect,
		clipGl: Rect | undefined,
	): { x: number; y: number; width: number; height: number } | 'empty' | null {
		if (!clipGl) return null;
		const overlap = intersectRects(viewGl, clipGl);
		if (overlap[2] <= 0 || overlap[3] <= 0 || viewGl[2] <= 0 || viewGl[3] <= 0) return 'empty';
		const x0 = ((overlap[0] - viewGl[0]) / viewGl[2]) * this.targetWidth;
		const x1 = ((overlap[0] + overlap[2] - viewGl[0]) / viewGl[2]) * this.targetWidth;
		const y0 = ((overlap[1] - viewGl[1]) / viewGl[3]) * this.targetHeight;
		const y1 = ((overlap[1] + overlap[3] - viewGl[1]) / viewGl[3]) * this.targetHeight;
		const left = Math.max(0, Math.min(this.targetWidth, Math.floor(Math.min(x0, x1))));
		const right = Math.max(0, Math.min(this.targetWidth, Math.ceil(Math.max(x0, x1))));
		const bottom = Math.max(0, Math.min(this.targetHeight, Math.floor(Math.min(y0, y1))));
		const top = Math.max(0, Math.min(this.targetHeight, Math.ceil(Math.max(y0, y1))));
		const width = right - left;
		const height = top - bottom;
		if (width <= 0 || height <= 0) return 'empty';
		return { x: left, y: bottom, width, height };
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
		this.bindTexture(3, this.verticalContext ?? this.textures.wings);
		this.uniform1i(u, 'overview', 0);
		this.uniform1i(u, 'coverage', 1);
		this.uniform1i(u, 'wings', 2);
		this.uniform1i(u, 'caps', 3);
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
		this.bindMembership(u, scene);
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

	private bindCoast(u: Pipeline['uniforms'], coast: ZoomCoast): void {
		if (!this.textures) return;
		const fallback = this.textures.boundaries;
		const { incoming, retained, retired } = coast;
		this.gl.uniform3f(u.fieldZooms, incoming?.z ?? 0, retained?.z ?? 0, retired?.z ?? 0);
		if (retired) this.uniform4f(u, 'retiredRect', ...retired.rectGl);
		this.uniform1f(u, 'arrival', coast.arrival);
		const bind = (prefix: string, unit: number, field: ShoreField | null) => {
			// Only relief needs both shore textures simultaneously.
			if (u[`${prefix}Shore`]) {
				const textures = field && this.workerFields.get(field.revision);
				this.bindTexture(unit, textures?.shore ?? fallback);
				this.uniform1i(u, `${prefix}Shore`, unit);
			}
			if (field) this.uniform4f(u, `${prefix}Rect`, ...field.rectGl);
		};
		bind('old', 6, coast.retained);
		bind('new', 7, coast.incoming);
	}

	renderZoomRelief(state: ZoomReliefState): void {
		if (
			!this.textures ||
			!this.content ||
			!this.zoomRelief ||
			!this.targetWidth ||
			!this.targetHeight
		) {
			return;
		}
		const gl = this.gl;
		gl.bindFramebuffer(gl.FRAMEBUFFER, this.content.framebuffer);
		gl.viewport(0, 0, this.targetWidth, this.targetHeight);
		const u = this.use(this.zoomRelief);
		this.bindTexture(0, this.textures.overview);
		this.bindTexture(1, this.textures.coverage);
		this.bindTexture(2, this.textures.wings);
		this.bindTexture(5, this.verticalContext ?? this.textures.wings);
		this.bindCoast(u, state.coast);
		this.uniform1i(u, 'overview', 0);
		this.uniform1i(u, 'coverage', 1);
		this.uniform1i(u, 'wings', 2);
		this.uniform1i(u, 'caps', 5);
		this.uniform2f(u, 'resolution', this.targetWidth, this.targetHeight);
		this.uniform1f(u, 'context', 1);
		this.uniform1f(u, 'angle', 0.62);
		this.uniform1f(u, 'azimuth', 155.77);
		this.uniform1f(u, 'detail', 1.1);
		this.uniform4f(u, 'view', ...state.viewGl);
		this.uniform1f(u, 'zoom', state.zoom);
		gl.disable(gl.SCISSOR_TEST);
		for (const layer of state.terrains) {
			const scissor = this.scissorForClip(state.viewGl, layer.clipGl);
			if (scissor === 'empty') continue;
			let terrain: WebGLTexture = this.textures.overview;
			if (layer.kind === 'local') {
				if (this.localTerrain && this.localTerrain.revision === layer.revision) {
					terrain = this.localTerrain.texture;
				} else if (this.midRelief) {
					terrain = this.midRelief;
				}
			} else if (layer.kind === 'mid' && this.midRelief) {
				terrain = this.midRelief;
			}
			this.bindTexture(4, terrain);
			this.uniform1i(u, 'terrain', 4);
			this.uniform4f(u, 'crop', ...layer.cropGl);
			this.uniform1f(u, 'step', layer.step);
			this.uniform1f(u, 'definition', layer.definition);
			if (scissor && layer.clipGl) {
				this.uniform4f(u, 'validTerrain', ...layer.clipGl);
				gl.enable(gl.BLEND);
				gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
				gl.enable(gl.SCISSOR_TEST);
				gl.scissor(scissor.x, scissor.y, scissor.width, scissor.height);
			} else {
				this.uniform4f(u, 'validTerrain', 0, 0, 0, 0);
				gl.disable(gl.SCISSOR_TEST);
			}
			this.drawTriangle();
			if (scissor) gl.disable(gl.BLEND);
		}
		gl.disable(gl.SCISSOR_TEST);
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		this.passDirty = false;
	}

	private drawTideLayer(
		u: Pipeline['uniforms'],
		state: ZoomTideState,
		clipGl: Rect | undefined,
	): void {
		const gl = this.gl;
		const clip = this.scissorForClip(state.viewGl, clipGl);
		if (clip === 'empty') return;
		this.uniform1f(u, 'resolve', state.resolve);
		if (!state.retainedGl) {
			if (clip) {
				gl.enable(gl.SCISSOR_TEST);
				gl.scissor(clip.x, clip.y, clip.width, clip.height);
			} else {
				gl.disable(gl.SCISSOR_TEST);
			}
			this.drawTriangle();
			return;
		}

		// Partition this field in framebuffer pixels so each pixel is drawn once
		// with the same index/shore bindings, even at fractional crop boundaries.
		const retained = this.scissorForClip(
			state.viewGl,
			clipGl ? intersectRects(clipGl, state.retainedGl) : state.retainedGl,
		);
		const { x, y, width, height } = clip ?? {
			x: 0,
			y: 0,
			width: this.targetWidth,
			height: this.targetHeight,
		};
		gl.enable(gl.SCISSOR_TEST);
		const draw = (left: number, bottom: number, w: number, h: number) => {
			if (w <= 0 || h <= 0) return;
			gl.scissor(left, bottom, w, h);
			this.drawTriangle();
		};
		if (!retained || retained === 'empty') {
			draw(x, y, width, height);
			return;
		}
		const right = retained.x + retained.width;
		const top = retained.y + retained.height;
		draw(x, y, retained.x - x, height);
		draw(right, y, x + width - right, height);
		draw(retained.x, y, retained.width, retained.y - y);
		draw(retained.x, top, retained.width, y + height - top);
		this.uniform1f(u, 'resolve', 1);
		draw(retained.x, retained.y, retained.width, retained.height);
	}

	renderZoomTide(state: ZoomTideState): void {
		if (
			!this.textures ||
			!this.content ||
			!this.scene ||
			!this.zoomTide ||
			!this.overlapTide ||
			!this.targetWidth ||
			!this.targetHeight
		) {
			return;
		}
		const gl = this.gl;
		const priorTexture = state.usePrior && this.prior ? this.prior.texture : this.content.texture;
		gl.bindFramebuffer(gl.FRAMEBUFFER, this.scene.framebuffer);
		gl.viewport(0, 0, this.targetWidth, this.targetHeight);
		const { home, retained, incoming } = state.coast;
		// Without a selection or hover, one draw resolves the entire base.
		const layers =
			state.region || state.oldRegion ? [home, retained, incoming] : [incoming ?? retained ?? home];
		const overlap = layers.filter(Boolean).length > 1;
		const u = this.use(overlap ? this.overlapTide : this.zoomTide);
		this.bindMembership(u, state);
		this.bindTexture(0, this.content.texture);
		this.bindTexture(3, priorTexture);
		this.uniform1i(u, 'content', 0);
		this.uniform1i(u, 'prior', 3);
		this.uniform2f(u, 'resolution', this.targetWidth, this.targetHeight);
		this.uniform1f(u, 'time', state.time);
		this.uniform2f(u, 'mouse', state.mouseX, state.mouseY);
		this.uniform1f(u, 'region', state.region);
		this.uniform1f(u, 'island', state.island);
		this.uniform1f(u, 'reveal', state.reveal);
		this.uniform1f(u, 'amount', state.amount);
		this.uniform4f(u, 'view', ...state.viewGl);
		this.uniform1f(u, 'zoom', state.zoom);
		this.uniform4f(u, 'priorView', ...state.priorViewGl);
		this.uniform2f(u, 'old', state.oldRegion, state.oldIsland);
		this.uniform1f(u, 'blend', state.blend);
		this.uniform1f(u, 'still', state.still);
		gl.disable(gl.SCISSOR_TEST);
		if (overlap) this.bindCoast(u, state.coast);
		// The relief and its prior resolve are identical for every layer. Only
		// the tide contribution changes. Draw from coarse to fine, skipping
		// fully covered fragments in the shader before any surf evaluation.
		let first = true;
		for (const [slot, layer] of layers.entries()) {
			if (!layer) continue;
			const field = this.workerFields.get(layer.revision);
			if (!first) {
				gl.enable(gl.BLEND);
				gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
			}
			this.bindTexture(1, field?.index ?? this.textures.index);
			this.bindTexture(2, field?.shore ?? this.textures.boundaries);
			this.uniform1i(u, 'index', 1);
			this.uniform1i(u, 'shore', 2);
			this.uniform1f(u, 'layer', slot);
			this.uniform4f(u, 'atlas', ...layer.rectGl);
			this.uniform1f(u, 'factor', state.zoom / layer.z);
			this.uniform2f(u, 'size', layer.w, layer.h);
			this.drawTideLayer(u, state, overlap && field ? layer.rectGl : undefined);
			first = false;
		}
		gl.disable(gl.BLEND);
		gl.disable(gl.SCISSOR_TEST);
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

	/**
	 * GPU index readback from the single active field revision (or the baked
	 * home index when fieldRevision is 0). Out-of-field coordinates return null;
	 * ids are never wrapped or clamped across edges.
	 */
	readIndexAt(fieldRevision: number, rectCpu: Rect, bigX: number, bigY: number): PickReadResult {
		const gl = this.gl;
		if (!this.textures || !this.pickFramebuffer || !this.indexReadbackOk) {
			return { ok: false, hit: null };
		}
		const field = this.workerFields.get(fieldRevision);
		if (fieldRevision && !field) return { ok: false, hit: null };
		const texture = field ? field.index : this.textures.index;
		const width = field ? field.w : 3840;
		const height = field ? field.h : 2304;
		const u = (bigX - rectCpu[0]) / rectCpu[2];
		const vTop = (bigY - rectCpu[1]) / rectCpu[3];
		if (u < 0 || u >= 1 || vTop < 0 || vTop >= 1) return { ok: true, hit: null };
		const col = Math.floor(u * width);
		const rowFromTop = Math.floor(vTop * height);
		if (col < 0 || col >= width || rowFromTop < 0 || rowFromTop >= height) {
			return { ok: true, hit: null };
		}
		gl.getError();
		gl.bindFramebuffer(gl.FRAMEBUFFER, this.pickFramebuffer);
		gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
		const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
		if (status !== gl.FRAMEBUFFER_COMPLETE) {
			gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			this.indexReadbackOk = false;
			return { ok: false, hit: null };
		}
		gl.pixelStorei(gl.PACK_ALIGNMENT, 1);
		const glY = height - 1 - rowFromTop;
		gl.readPixels(col, glY, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, this.pickPixel);
		let error = gl.getError();
		if (error !== gl.NO_ERROR && field) {
			// Some WebGL1 implementations require the attachment's RGB format for
			// raw RGB8 field textures; retry with RGB once before falling back.
			gl.readPixels(col, glY, 1, 1, gl.RGB, gl.UNSIGNED_BYTE, this.pickPixel);
			error = gl.getError();
		}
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

	readIndexKey(worldX: number, worldY: number): [number, number, number] | null {
		const gl = this.gl;
		if (!this.textures || !this.pickFramebuffer) return null;
		const col = Math.floor(worldX * 2.4);
		const rowFromTop = Math.floor(worldY * 2.4);
		if (col < 0 || col >= 3840 || rowFromTop < 0 || rowFromTop >= 2304) return null;
		gl.bindFramebuffer(gl.FRAMEBUFFER, this.pickFramebuffer);
		gl.framebufferTexture2D(
			gl.FRAMEBUFFER,
			gl.COLOR_ATTACHMENT0,
			gl.TEXTURE_2D,
			this.textures.index,
			0,
		);
		gl.readPixels(col, 2303 - rowFromTop, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, this.pickPixel);
		gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		return [this.pickPixel[0], this.pickPixel[1], this.pickPixel[2]];
	}

	dispose(loseContext = false): void {
		if (this.requests.signal.aborted) return;
		this.requests.abort();
		const gl = this.gl;
		if (gl.isContextLost()) return;
		this.deleteTarget(this.content);
		this.deleteTarget(this.scene);
		this.deleteTarget(this.prior);
		this.retainField(0);
		if (this.localTerrain) gl.deleteTexture(this.localTerrain.texture);
		if (this.midRelief) gl.deleteTexture(this.midRelief);
		if (this.verticalContext) gl.deleteTexture(this.verticalContext);
		if (this.pickFramebuffer) gl.deleteFramebuffer(this.pickFramebuffer);
		if (this.textures) {
			Object.values(this.textures).forEach((texture) => gl.deleteTexture(texture));
		}
		[
			this.relief,
			this.tide,
			this.zoomRelief,
			this.zoomTide,
			this.overlapTide,
			this.display,
		].forEach((pipeline) => {
			if (pipeline) gl.deleteProgram(pipeline.program);
		});
		if (this.vertexBuffer) gl.deleteBuffer(this.vertexBuffer);
		this.textures = null;
		this.localTerrain = null;
		this.midRelief = null;
		this.verticalContext = null;
		this.content = null;
		this.scene = null;
		this.prior = null;
		this.pickFramebuffer = null;
		if (loseContext) gl.getExtension('WEBGL_lose_context')?.loseContext();
	}
}
