<!-- last verified: 2026-12-22 -->

# Geography and region data

## Sources

- **Approved boundaries:** `/Users/arvi/Repos/Designs/exonusa/assets/vectors/indonesia-geographic-2026-06-smooth-20.svg`, 26,721,338 bytes, build-time only, never shipped. ViewBox `0 0 3200 1920`. Metadata: BIG BATASWILAYAH 12 June 2026, 38 provinces, 416 regencies and 98 cities, Wilayah ID aggregation, Kepmendagri codes, 20% coast / 10% inland / 0% international quadratic smoothing. It contains 559 paths: 514 `region-<prov>-<reg>` paths, 38 `border-...` province-border paths and 7 `country-...` neighbor paths.
- **Big-2026 index texture:** `static/shaders/textures/indonesia-big-2026-index-20.png`, 3840x2304 RGB. Decoded with `key = r + 256*g + 65536*b`, `island = floor((key + 16) / 576)`, `region = key - 576*island`. The highest island ID in the texture is 22688.
- **Prototype name list:** the `names[]` array inside the prototype's `#geometry` JSON block (514 strings, one per region index). This is the order used by the index texture's region ids.
- **Approved EPSG:4326 georeference (LRen7):** BIG CPU x east, y south; `lon(x) = 90.953823 + x / 35.46239902584`, `lat(y) = 12.819196 - (y + 64.8) / 35.4515643003`. The axis scales differ slightly and are never averaged. The old prototype formula is superseded. The approximate `world = svg * 0.5` relation is the q4UL7 1600x960 display frame; the approved BIG world uses `x = 0.6 * svgX` and `y = 0.6 * svgY - 64.8`, which is `x_big = 1.2*x_q4`, `y_big = 1.2*y_q4 - 64.8`.

## Responsive home framing and wings

The geographic world frame stays 1600x960 (the q4UL7 frame); region ids, bboxes, polygons and index coordinates are unchanged. Projection onto a desktop viewport uses the approved responsive home camera from Pen note `pe9hN`:

```text
s = min(Wcss / 1600, Hcss / 800)
screenX = Wcss / 2 + (worldX - 800) * s
screenY = Hcss / 2 + (worldY - 480) * s
```

- At 1920x1080 (`s = 1.2`), 2560x1440 (`s = 1.6`) and 3840x2160 (`s = 2.4`) the visible reference width is 1600 and the height is 900, so the world view is `[0, 30, 1600, 900]`: 30 px (3.125% of 960) is cropped from the top and bottom, and the country spans about 85% of the frame width.
- At 5:3 the full `[0, 0, 1600, 960]` frame is visible. At aspect ratios below 5/3 (for example 3:2) the width stays 1600 and the height grows (`1600 / aspect`, e.g. 1066.67 at 3:2); the responsive shader fills vertical pixels outside `[0, 960]` with analytic ocean.
- Above 2:1 the height is held at 800 reference units and the view widens. At 3440x1440 (`s = 1.8`) the world rect is `[-155.5556, 80, 1911.1111, 800]`, adding 280 CSS px of context per side. That context comes from `u_wings` (`static/shaders/textures/indonesia-big-2026-ultrawide-context.png`, 2304x1728): Natural Earth 10m land/coast context and Mapzen Terrarium z6 relief shaded at the home light, not selectable region geometry.
- Picking rejects coordinates outside the 1600x960 atlas (`world x < 0`, `x >= 1600`, `y < 0`, `y >= 960`). The GPU index readback bounds-checks `col`/`row` before sampling and returns `null`; the CPU fallback's bboxes also reject wing coordinates. Neither path clamps or wraps ids at the atlas edges. Verified by e2e hover/click tests in both ultrawide wings.
- Overlays (island labels, 14 pins, town labels, guide stops) project world anchors through the same responsive transform. Pin rings scale by `min(sqrt(s), 1.2)` while their centers stay on the world anchors; the 14 measured centers match the four Pen frames within 0.015 px.

## Zoom world and worker masks

- **BIG CPU frame:** top-left origin, x east, y south, home `[0,-64.8,1920,1152]`, centre `(960,511.2)`. q4UL7 (1600x960) remains the public UI/picking fallback frame; BIG is used for zoom shaders, worker rasterization, tile georeference and GL uniforms. `y_big = 1.2*y_q4 - 64.8`; a rect becomes GL `[L, 960-T-h, w, h]`.
- **Zoom camera:** big width `max(1920, 960*W/H)/z`, height `width*H/W`, centred on the requested world point; equivalent to q4 home rect / z. Fit is `[0,-28.8,1920,1080]` CPU at Full HD.
- **Generated mask graph:** `masks.generated.json` stores all **514 region paths**, **7 country paths** and **38 province border paths** from the approved SVG, flattened/simplified at 0.02 BIG px with 0.001 BIG quantisation. Region paths are grouped into outer/hole parts (22,658 region parts, 23,439 rings, 494,494 points) and each part is assigned the exact big-2026 island id from the approved index texture (8,372 sub-pixel islets used nearby same-region pixels or dominant-island fallback; 1,770 of those with area <1e-4 kept the dominant island). Country paths produce 154 parts across 7 countries; province border paths produce 41 open polylines across 38 borders. The 26.7 MB SVG is not shipped.
- **Worker:** rasterizes the graph in view space with 5.5% padding per side at field dimensions `round(buffer*1.11)` capped at 2640 px longest edge. It outputs one revision of raw RGB8 index (`key = 576*island + region`, exact region/island ids incl. 22-unit offshore ownership; zero region never selects) and shore (R signed outer shore, G internal border distance, B domestic eligible coastal band) rows with row 0 north; renderer flips rows once, index NEAREST, shore LINEAR, no mipmaps, CLAMP_TO_EDGE. Working pixel masks close 1-pixel simplification cracks so borders are not false coasts. Details and calibrated encodings are in `docs/engine.md`.
- **Picking:** GPU FBO readback bounds-checks the current field rect/atlas (or home index fallback); ocean/foreign/wing/out-of-field returns null, never a wrapped adjacent id. CPU fallback `pickRegionByGeometry` uses the compact q4 geometry.

## Generator

Change `scripts/generate-geography.mjs` and regenerate `regions.generated.json`, `geometry.generated.json`, `masks.generated.json` and `islands.generated.json` in `src/lib/data/`. Never hand-edit these outputs or renumber the region IDs. The index texture and prototype `names[]` define IDs 1..514 independently of SVG path order.

Use the approved, read-only design sources. Adjust the input paths below to their local location. To check the generator without replacing tracked outputs, pass a temporary directory to `--out` and compare all four files with `src/lib/data/`.

```sh
node scripts/generate-geography.mjs \
  --svg /Users/arvi/Repos/Designs/exonusa/assets/vectors/indonesia-geographic-2026-06-smooth-20.svg \
  --prototype /Users/arvi/Repos/Designs/exonusa/assets/html/explonusa-discovery-prototype.html \
  --index /Users/arvi/Repos/Designs/exonusa/assets/shaders/textures/indonesia-big-2026-index-20.png \
  --out src/lib/data
```

Options: `--out` defaults to `src/lib/data`; `--tolerance` defaults to `0.35` world px for the compact q4 picking geometry; `--mask-tolerance` defaults to `0.02` BIG world px, `--mask-flatten` to `0.01` BIG world px and `--mask-quant` to `1000` (1/1000 BIG px) for the high-resolution worker graph. The script requires `pngjs` (dev dependency: generator and e2e tile/PNG helpers) and fails loudly if any check below fails. It still writes byte-identical `regions.generated.json` (184,788 bytes) and `geometry.generated.json` (503,539 bytes) for the prior conventions plus `masks.generated.json` (7,503,523 bytes).

### What the script does

1. Reads only `region-*` paths from the SVG. Supported commands are `M`, `L`, `l`, `Q`, `q`, `Z`, `z` and relative forms. Local coordinates are translated by each path's `translate(...)` and then scaled into world coordinates (`SVG * 0.5`).
2. Flattens quadratic curves adaptively using the control-point deviation. Computes exact unsimplified bboxes from the flattened rings.
3. Resolves region code/name/type from each path: `id="region-<prov>-<reg>"`, `data-code="<prov>.<reg>"`, `inkscape:label` for the official `Kabupaten ...` or `Kota ...` name. Type is `City` for `Kota ...`, otherwise `Regency`. `shortName` strips `Kabupaten `, `Kota `, or `Kota Administrasi `.
4. Finds interior probe points using even-odd scanlines across all rings of a region, maps each probe to the index texture (`col = floor(worldX * 2.4)`, `row = floor(worldY * 2.4)`) and decodes its region id. The dominant decoded id is the region's id. Every SVG region must resolve to one unique id and all ids 1..514 must be covered.
5. Compares each resolved id's approved SVG name with `prototypeNames[id - 1]` after NFD accent stripping, lowercasing and removing all non-alphanumeric characters. Every id must match.
6. Scans every index-texture pixel to count island ids per region and stores the dominant island and its pixel count as `island` and `islandPixels`.
7. Simplifies each ring with Ramer-Douglas-Peucker at 0.35 world px tolerance, preserves small islands as at least a triangle, quantizes to 0.1 world px (`quant: 10`, integer coordinates), drops duplicate/empty rings, and writes the compact q4 JSON files. Oxfmt ignores these generated JSON files.
8. Parses all `<path>` elements again for the zoom mask graph in BIG coordinates: 514 `region-*` paths (closed, grouped into outer/hole parts and assigned exact island ids from the approved index texture), 7 `country-*` paths (closed parts) and 38 `border-*` province paths (open polylines, no closing chord). Region/country paths are flattened to 0.01 BIG px and simplified to 0.02 BIG px. It asserts 514 mapped regions, 7 country codes and 38 province ids before writing `masks.generated.json`. Latest run: 22,658 region parts, 154 country parts, 38 province paths / 41 polylines, 494,494 points, 23,439 rings, 8,372 island fallbacks, 1,770 unresolved dominant-island fallbacks (sub-pixel islets).
9. Combines the final mask parts with every direct land `(region, island)` pair counted in step 6. Writes the sorted, distinct positive island IDs per region to `islands.generated.json`. Generation fails if any region has no worker mask islands. Ocean pixels never add members.

## Mapping verification (the dossier's flagged assumption)

The dossier flagged that the prototype's 514 names are ordered by Wilayah ID and might not match the `region-<prov>-<reg>` ids. That assumption was checked against the approved geometry, the big-2026 index texture and the prototype names.

- 514 SVG regions produced 58,923 primary interior probe votes.
- Every SVG region resolved to one index id; the minimum primary vote count per region was 63.
- The 514 dominant ids were unique and covered all ids 1..514 (no missing id, no collision).
- 327 regions also had minor secondary probe hits (maximum 48 votes for a secondary id, always below the primary count). These come from probe points falling near boundary pixels or enclave edges in the index raster while the SVG is a smoothed polygon; the dominant id is unambiguous in every case.
- All 514 prototype `names[id - 1]` entries matched the approved SVG label after normalization. There are 9 exact spelling variants; the approved SVG label is used as the region `name`:

| id  | code  | slug           | approved label            | prototype `names[id - 1]` |
| --- | ----- | -------------- | ------------------------- | ------------------------- |
| 24  | 12.01 | `region-12-01` | Kabupaten Tapanuli Tengah | Kabupaten Tapanuli_Tengah |
| 114 | 16.73 | `region-16-73` | Kota Lubuk Linggau        | Kota Lubuklinggau         |
| 147 | 19.71 | `region-19-71` | Kota Pangkal Pinang       | Kota Pangkalpinang        |
| 154 | 21.72 | `region-21-72` | Kota Tanjung Pinang       | Kota Tanjungpinang        |
| 342 | 62.71 | `region-62-71` | Kota Palangkaraya         | Kota Palangka Raya        |
| 389 | 72.04 | `region-72-04` | Kabupaten Toli-Toli       | Kabupaten Tolitoli        |
| 394 | 72.09 | `region-72-09` | Kabupaten Tojo Una Una    | Kabupaten Tojo Una-Una    |
| 439 | 74.72 | `region-74-72` | Kota Bau Bau              | Kota Baubau               |
| 483 | 92.03 | `region-92-03` | Kabupaten Fak Fak         | Kabupaten Fakfak          |

Important id checks:

- Bintan and Karimun appear in the opposite order in SVG path order, but the index follows prototype name order: `region-21-01` (Kabupaten Bintan) is index id 149 and `region-21-02` (Kabupaten Karimun) is id 148. Using SVG path order as ids would swap them in hover/click readouts and panel selections.
- `region-32-01` (Kabupaten Bogor) is id 161 and `region-32-71` (Kota Bogor) is id 179. A naive single-ring probe for Kabupaten Bogor landed inside the Kota Bogor enclave and returned 179; even-odd probing across all rings fixed the mapping.
- `region-31-71` (Kota Administrasi Jakarta Pusat) is id 156. The approved label keeps "Administrasi" in `shortName` as "Jakarta Pusat" after stripping the `Kota Administrasi ` prefix.

The generator repeats all of these assertions on every run and records the spelling variants in `regions.generated.json` under `verification`.

## Generated files

### `src/lib/data/regions.generated.json` (184,788 bytes)

Shape: `{ source, frame, verification, regions[] }`. Each region entry:

```ts
{
	id: number; // big-2026 index id, 1..514
	code: string; // "32.01"
	slug: string; // "region-32-01"
	province: string; // "32"
	regency: string; // "01"
	name: string; // approved official label, e.g. "Kabupaten Bogor"
	shortName: string; // "Bogor"
	type: 'Regency' | 'City';
	bbox: [number, number, number, number]; // [x, y, w, h] in 1600x960 world px
	island: number; // dominant big-2026 island id, from pixel counts
	islandPixels: number; // number of index-texture pixels counted for that island
}
```

`verification.regions = 514`, `indexIdsMatched = 514`, `prototypeNamesMatched = 514`, `probeVotes = 58923`, `minPrimaryProbeVotes = 63`, `secondaryProbeVotes = { regions: 327, max: 48 }`.

### `src/lib/data/geometry.generated.json` (503,539 bytes)

Shape: `{ quant: 10, frame: [1600, 960], regions: { "<id>": number[][][] } }`. Each region maps to an array of rings; each ring is a flat array of integer `[x0, y0, x1, y1, ...]` in world px times 10. Rings are even-odd, matching SVG `fill-rule="evenodd"`, so holes and enclaves work without explicit hole flags. The generated geometry has 46,946 points across 7,742 rings from 1,881,435 flattened input points. Bboxes in metadata are computed from the unsimplified geometry; the simplified rings are used only for the CPU picking fallback. The live worker uses `masks.generated.json` instead.

### `src/lib/data/masks.generated.json` (7,503,523 bytes)

Shape: `{ version: 1, world: { left: 0, top: -64.8, width: 1920, height: 1152 }, georeference, quant: 1000, tolerance: 0.02, regions, countries, provinces }`. `regions` entries are `[regionId, islandId, outerFlatCoords, holesFlatCoords[]]`; `countries` entries are `[code, outer, holes]`; `provinces` are flat open polylines. Flat coordinates are integer `x*1000, y*1000` in BIG top-left world units. The worker converts them back to Float32 once and uses them for view-space rasterization and distance/border seeds. This is the only generated file containing all 514 region paths, 7 country paths and 38 province border paths at deep-zoom resolution.

### `src/lib/data/islands.generated.json` (22,882 bytes)

`byRegion[id]` contains every island assigned to the region in either the worker graph or the Fit index. The Fit raster adds 24 land owners across 18 regions, including Bulungan islands 232 and 238. Some small parts use a different ID in the worker because of the generation fallbacks. Slot 0 is empty.

The combined lookup has 226 multi-island regions out of 514, with up to 363 members (Raja Ampat) and `maxIslandId` 22688. A shared island appears in each applicable list. For example, Klungkung and Badung both include Bali (15), while their detached islands remain separate. The renderer loads this lookup at Fit without parsing the worker graph.

### `src/lib/data/regions.ts`

Typed accessors and helpers:

- `regions`, `regionById`, `regionBySlug`, `regionByCode` (accepts `32.01` or `region-32-01`), `geography` (verification metadata).
- `searchRegions(query, limit = 48)` ranks exact, prefix and substring matches over the full `Kabupaten`/`Kota` names, short names, codes and type names.
- `pickRegionByGeometry(x, y)` does bbox rejection and even-odd point-in-polygon over the quantized rings; it is the engine's fallback when GPU index readback is unavailable.
- `boundsOfRegions(ids)` unions bboxes.

## Curated content and state mapping

Edit `src/lib/data/places.ts` directly for places, guides, towns, pins, island labels and credits. These are separate from generated region data. Keep [attribution](attribution.md) in sync with credit changes.

`src/lib/data/places.ts` contains 16 curated places: 8 photo places ported from `discovery.js` (Ulun Danu Beratan, Jatiluwih Rice Terraces, Tanah Lot, Lake Toba, Raja Ampat, Padar Island, Borobudur, Bunaken) with the original notes, authors, licences and Commons URLs, plus 8 landmark pins (Harau Valley, Belitung, Tanjung Puting, Derawan, Tana Toraja, Wakatobi, Baliem Valley, Cenderawasih Bay) with concise new notes. Photo files are in `static/images/discovery/`, 464,090 bytes total.

- Place coordinates are in the 1600x960 world. Photo-pin coordinates use the Pen anchors (Lake Toba `231,302`; Borobudur `568.9,603.5`; Bunaken `998.5,330.6`; Padar `845.2,634.8`; Raja Ampat `1161.9,395.6`); featured Bali is `714,626`; the eight dot pins use their Pen positions. Bali's three photo places use the georeferenced converted points (`715.5,623.2`, `714.5,626`, `713.2,633.4`).
- Place `regionId` values were chosen from the verified index map at the anchor: Ulun Danu/Jatiluwih/Tanah Lot 275 (Tabanan), Lake Toba 40 (Samosir), Raja Ampat 511, Padar 307 (Manggarai Barat), Borobudur 195 (Magelang), Bunaken 382 (Manado), Harau Valley 63 (Lima Puluh Kota), Belitung 146 (Belitung Timur), Tanjung Puting 329 (Kotawaringin Barat), Derawan 358 (Berau), Tana Toraja 416, Wakatobi 429, Baliem Valley 501 (Jayawijaya), Cenderawasih Bay 485 (Teluk Wondama).
- Five towns (Singaraja, Negara, Ubud, Denpasar, Amlapura) use converted coordinates and verified region ids 281, 274, 277, 282, 280. Denpasar has type `City`, the rest `Town`.
- Five island labels use the Pen centers: SUMATRA `326,408.125`, JAVA `575,634.125`, KALIMANTAN `660,381.125`, SULAWESI `922,442.125`, PAPUA `1383,540.125`.
- Seven guides are ported from `discovery.js`: `bali`, `diving`, `temples`, `shore`, `walks`, `quick`, `quiet`. Guide rows reference the first eight places, so row thumbnails are always available.
- Search results are merged in `src/lib/data/search.ts`: curated Bali/guide/town/place results first, then ranked region results. Selecting a region calls `DiscoveryState.selectRegion`, sets selection and flies to the region bbox. Selecting a place or guide opens the corresponding panel.

## Known limits

- The compact q4 geometry is simplified for CPU picking (0.35 world px tolerance). Pixel-exact picking uses the GPU field index (worker or home fallback); the CPU fallback can differ by roughly a pixel at coastlines.
- Wing context outside the 1600x960 atlas is visual only (Natural Earth/Mapzen context from `u_wings`); it never produces a region id. For aspect <= 5/3, the extra vertical area shows analytic ocean (or tall-viewport caps when the approved relief shader's `u_caps` branch is active), not selectable land geography.
- The worker mask graph is a 0.02 BIG-px simplified extraction of the approved SVG (0.01 BIG-px curve flattening, 0.001 BIG quantisation) with tiny-island stamps and crack closing; it is not the raw SVG. Tiny sub-pixel islets that fall outside approved-index pixels can inherit the dominant island id.
- `island` in region metadata is the dominant island by pixel count. It supplies the hit for selections without a pointer. GPU picks preserve the exact per-pixel island. Both use `byRegion` for [regional surf](engine.md#regional-tide).
- The approved SVG is display-smoothed ("indicative display boundaries, not a legal survey"); no legal boundary claim is made.
- The source SVG and prototype HTML are never copied into the project or build output. Only derived JSON, textures, shaders and photos are shipped.
