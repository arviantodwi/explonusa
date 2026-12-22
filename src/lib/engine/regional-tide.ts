import islands from '../data/islands.generated.json' with { type: 'json' };

const { byRegion, maxIslandId } = islands;
export const ISLAND_WIDTH = 256;
export const ISLAND_HEIGHT = Math.ceil((maxIslandId + 1) / ISLAND_WIDTH);

/** One texel per owner, indexed directly by island ID. Row zero starts at GL y=0. */
export function writeMembership(pixels: Uint8Array, region: number, previous: number): void {
	pixels.fill(0);
	for (const island of byRegion[region] ?? []) pixels[4 * island] = 255;
	for (const island of byRegion[previous] ?? []) pixels[4 * island + 1] = 255;
}

// Keep the approved GLSL files intact for reference renders. Both live passes
// resolve the region on the CPU; only zoom also shades u_old during a blend.
const membership = `
uniform sampler2D u_members;
bool memberIsland(float island, float region) {
  if (island < .5 || island > ${maxIslandId}.) return false;
  const vec2 size = vec2(${ISLAND_WIDTH}., ${ISLAND_HEIGHT}.);
  vec2 texel = vec2(mod(island, size.x), floor(island / size.x));
  vec2 flags = texture2D(u_members, (texel + .5) / size).rg;
  return (region == u_region ? flags.r : flags.g) > .5;
}
`;

export function regionalTideSource(source: string, zoom: boolean): string {
	const gate = 'activeID.y>.5&&abs(id.y-activeID.y)<.5';
	const seam = 'swellRoom(q,activeID.y,offshore)';
	if (!source.includes(gate) || (zoom && !source.includes(seam))) {
		throw new Error('Unexpected island ownership test in the approved tide shader');
	}
	return source
		.replace('vec3 shade(', `${membership}\nvec3 shade(`)
		.replace(gate, 'memberIsland(id.y,activeID.x)')
		.replace(seam, 'swellRoom(q,id.y,offshore)');
}
