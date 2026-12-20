import tideOrbSource from './shaders/discovery-tide.glsl?raw';

let orbPromise: Promise<string | null> | null = null;

/**
 * Renders the approved discovery-tide.glsl orb once into a small PNG data URL.
 * Sharing one bitmap keeps every orb instance free of a persistent WebGL context.
 */
export function getTideOrbDataUrl(): Promise<string | null> {
	if (orbPromise) return orbPromise;
	orbPromise = Promise.resolve().then(() => {
		const canvas = document.createElement('canvas');
		const size = 128;
		canvas.width = size;
		canvas.height = size;
		const gl = canvas.getContext('webgl', {
			alpha: false,
			depth: false,
			stencil: false,
			antialias: false,
			preserveDrawingBuffer: true,
		});
		if (!gl) return null;
		try {
			const compile = (type: number, source: string) => {
				const shader = gl.createShader(type);
				if (!shader) throw new Error('shader');
				gl.shaderSource(shader, source);
				gl.compileShader(shader);
				if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error('shader compile');
				return shader;
			};
			const vertex = compile(
				gl.VERTEX_SHADER,
				'attribute vec2 pos; void main(){gl_Position=vec4(pos,0.,1.);}',
			);
			const fragment = compile(gl.FRAGMENT_SHADER, tideOrbSource);
			const program = gl.createProgram();
			if (!program) throw new Error('program');
			gl.attachShader(program, vertex);
			gl.attachShader(program, fragment);
			gl.bindAttribLocation(program, 0, 'pos');
			gl.linkProgram(program);
			if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('link');
			const buffer = gl.createBuffer();
			gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
			gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
			gl.enableVertexAttribArray(0);
			gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
			gl.useProgram(program);
			gl.viewport(0, 0, size, size);
			gl.uniform2f(gl.getUniformLocation(program, 'u_resolution'), size, size);
			gl.uniform1f(gl.getUniformLocation(program, 'u_phase'), 1.2);
			gl.drawArrays(gl.TRIANGLES, 0, 3);
			const url = canvas.toDataURL('image/png');
			gl.deleteBuffer(buffer);
			gl.deleteProgram(program);
			gl.deleteShader(vertex);
			gl.deleteShader(fragment);
			gl.getExtension('WEBGL_lose_context')?.loseContext();
			return url;
		} catch {
			gl.getExtension('WEBGL_lose_context')?.loseContext();
			return null;
		}
	});
	return orbPromise;
}
