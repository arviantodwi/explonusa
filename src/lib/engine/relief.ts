function blur(source: Float32Array, width: number, height: number, radius: number): Float32Array {
	const n = width * height;
	const horizontal = new Float32Array(n);
	const out = new Float32Array(n);
	const window = 2 * radius + 1;
	for (let y = 0; y < height; y++) {
		const row = y * width;
		let sum = 0;
		for (let x = -radius; x <= radius; x++) {
			sum += source[row + Math.max(0, Math.min(width - 1, x))];
		}
		for (let x = 0; x < width; x++) {
			horizontal[row + x] = sum / window;
			sum +=
				source[row + Math.min(width - 1, x + radius + 1)] - source[row + Math.max(0, x - radius)];
		}
	}
	for (let x = 0; x < width; x++) {
		let sum = 0;
		for (let y = -radius; y <= radius; y++) {
			sum += horizontal[x + width * Math.max(0, Math.min(height - 1, y))];
		}
		for (let y = 0; y < height; y++) {
			out[x + width * y] = sum / window;
			sum +=
				horizontal[x + width * Math.min(height - 1, y + radius + 1)] -
				horizontal[x + width * Math.max(0, y - radius)];
		}
	}
	return out;
}

/**
 * Port of the prototype worker's Mapzen/Terrarium relief encoder.
 * Input heights are quantised 0..255 as 3.6 * sqrt(metres); output is RGB
 * (height byte, slope byte, coverage byte).
 */
export function encodeRelief(dem: Uint8Array, width: number, height: number): Uint8Array {
	const n = width * height;
	const p = new Float32Array(n);
	for (let i = 0; i < n; i++) p[i] = (dem[i] / 3.6) ** 2;
	const near = blur(p, width, height, 2);
	const mid = blur(p, width, height, 7);
	const far = blur(p, width, height, 23);
	const out = new Uint8Array(3 * n);
	const clampByte = (value: number) => Math.min(255, Math.max(0, Math.round(value * 255)));
	const at = (array: Float32Array, index: number) => array[Math.max(0, Math.min(n - 1, index))];
	for (let i = 0; i < n; i++) {
		const v = p[i];
		if (v === 0) {
			out[3 * i + 1] = 45;
			out[3 * i + 2] = 122;
			continue;
		}
		const ratio = (d: number, r: number) => d / Math.sqrt(d * d + r * r);
		const amplitude =
			0.42 +
			0.19 * ratio(v - near[i], 85) +
			0.22 * ratio(v - mid[i], 220) +
			0.12 * ratio(v - far[i], 475);
		const dx =
			(at(p, i + 1) - at(p, i - 1)) * 0.65 +
			(at(near, i + 3) - at(near, i - 3)) * 0.24 +
			(at(mid, i + 7) - at(mid, i - 7)) * 0.11;
		const dy =
			(at(p, i + width) - at(p, i - width)) * 0.65 +
			(at(near, i + width * 3) - at(near, i - width * 3)) * 0.24 +
			(at(mid, i + width * 7) - at(mid, i - width * 7)) * 0.11;
		const gain = 0.0026 + 0.006 * Math.exp(-v / 215);
		const sun =
			(0.195 + gain * (-dx * 0.69 + dy * 0.73)) / Math.sqrt(1 + gain * gain * (dx * dx + dy * dy));
		out[3 * i] = dem[i];
		out[3 * i + 1] = clampByte(sun);
		out[3 * i + 2] = clampByte(0.065 + 0.93 * amplitude);
	}
	return out;
}
