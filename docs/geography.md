<!-- verified against 72727c7 on 2026-12-20 --> (uncommitted)

# Geography and region data

## Sources

- **Approved boundaries:** `/Users/arvi/Repos/Designs/exonusa/assets/vectors/indonesia-geographic-2026-06-smooth-20.svg`, 26,721,338 bytes, build-time only, never shipped. ViewBox `0 0 3200 1920`. Metadata: BIG BATASWILAYAH 12 June 2026, 38 provinces, 416 regencies and 98 cities, Wilayah ID aggregation, Kepmendagri codes, 20% coast / 10% inland / 0% international quadratic smoothing. It contains 559 paths: 514 `region-<prov>-<reg>` paths, 38 `border-...` province-border paths and 7 `country-...` neighbor paths.
- **Big-2026 index texture:** `static/shaders/textures/indonesia-big-2026-index-20.png`, 3840x2304 RGB. Decoded with `key = r + 256*g + 65536*b`, `island = floor((key + 16) / 576)`, `region = key - 576*island`.
- **Prototype name list:** the `names[]` array inside the prototype's `#geometry` JSON block (514 strings, one per region index). This is the order used by the index texture's region ids.
- **Prototype georeference:** old prototype world used `lon(x) = 95.03 + (x - 144.551) * 45.9895 / 1630.898` and `lat(y) = 5.914 - (y - 180) * 16.9245 / 600`. Converting old place coordinates to the new Pen world uses the approved SVG metadata origin `(90.953823, 12.819196)` and `world = svg * 0.5`, giving `worldX = (lon - 90.953823) * 29.5519991882`, `worldY = (12.819196 - lat) * 29.54297025025`.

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

## Generator

`scripts/generate-geography.mjs` is the only producer of `src/lib/data/regions.generated.json` and `src/lib/data/geometry.generated.json`.

```sh
node scripts/generate-geography.mjs \
  --svg /Users/arvi/Repos/Designs/exonusa/assets/vectors/indonesia-geographic-2026-06-smooth-20.svg \
  --prototype /Users/arvi/Repos/Designs/exonusa/assets/html/explonusa-discovery-prototype.html \
  --index /Users/arvi/Repos/Designs/exonusa/assets/shaders/textures/indonesia-big-2026-index-20.png \
  --out src/lib/data
```

Options: `--out` defaults to `src/lib/data`; `--tolerance` defaults to `0.35` world px. The script requires `pngjs` (dev dependency) and fails loudly if any check below fails.

### What the script does

1. Reads only `region-*` paths from the SVG. Supported commands are `M`, `L`, `l`, `Q`, `q`, `Z`, `z` and relative forms. Local coordinates are translated by each path's `translate(...)` and then scaled into world coordinates (`SVG * 0.5`).
2. Flattens quadratic curves adaptively using the control-point deviation. Computes exact unsimplified bboxes from the flattened rings.
3. Resolves region code/name/type from each path: `id="region-<prov>-<reg>"`, `data-code="<prov>.<reg>"`, `inkscape:label` for the official `Kabupaten ...` or `Kota ...` name. Type is `City` for `Kota ...`, otherwise `Regency`. `shortName` strips `Kabupaten `, `Kota `, or `Kota Administrasi `.
4. Finds interior probe points using even-odd scanlines across all rings of a region, maps each probe to the index texture (`col = floor(worldX * 2.4)`, `row = floor(worldY * 2.4)`) and decodes its region id. The dominant decoded id is the region's id. Every SVG region must resolve to one unique id and all ids 1..514 must be covered.
5. Compares each resolved id's approved SVG name with `prototypeNames[id - 1]` after NFD accent stripping, lowercasing and removing all non-alphanumeric characters. Every id must match.
6. Scans every index-texture pixel to count island ids per region and stores the dominant island and its pixel count as `island` and `islandPixels`.
7. Simplifies each ring with Ramer-Douglas-Peucker at 0.35 world px tolerance, preserves small islands as at least a triangle, quantizes to 0.1 world px (`quant: 10`, integer coordinates), drops duplicate/empty rings, and writes both JSON files. Oxfmt ignores these generated JSON files.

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

Shape: `{ quant: 10, frame: [1600, 960], regions: { "<id>": number[][][] } }`. Each region maps to an array of rings; each ring is a flat array of integer `[x0, y0, x1, y1, ...]` in world px times 10. Rings are even-odd, matching SVG `fill-rule="evenodd"`, so holes and enclaves work without explicit hole flags. The generated geometry has 46,946 points across 7,742 rings from 1,881,435 flattened input points. Bboxes in metadata are computed from the unsimplified geometry; the simplified rings are used only for the CPU picking fallback and for building the opt-in worker graph.

### `src/lib/data/regions.ts`

Typed accessors and helpers:

- `regions`, `regionById`, `regionBySlug`, `regionByCode` (accepts `32.01` or `region-32-01`), `geography` (verification metadata).
- `searchRegions(query, limit = 48)` ranks exact, prefix and substring matches over the full `Kabupaten`/`Kota` names, short names, codes and type names.
- `pickRegionByGeometry(x, y)` does bbox rejection and even-odd point-in-polygon over the quantized rings; it is the engine's fallback when GPU index readback is unavailable.
- `boundsOfRegions(ids)` unions bboxes.

## Curated content and state mapping

`src/lib/data/places.ts` contains 16 curated places: 8 photo places ported from `discovery.js` (Ulun Danu Beratan, Jatiluwih Rice Terraces, Tanah Lot, Lake Toba, Raja Ampat, Padar Island, Borobudur, Bunaken) with the original notes, authors, licences and Commons URLs, plus 8 landmark pins (Harau Valley, Belitung, Tanjung Puting, Derawan, Tana Toraja, Wakatobi, Baliem Valley, Cenderawasih Bay) with concise new notes. Photo files are in `static/images/discovery/`, 464,090 bytes total.

- Place coordinates are in the 1600x960 world. Photo-pin coordinates use the Pen anchors (Lake Toba `231,302`; Borobudur `568.9,603.5`; Bunaken `998.5,330.6`; Padar `845.2,634.8`; Raja Ampat `1161.9,395.6`); featured Bali is `714,626`; the eight dot pins use their Pen positions. Bali's three photo places use the georeferenced converted points (`715.5,623.2`, `714.5,626`, `713.2,633.4`).
- Place `regionId` values were chosen from the verified index map at the anchor: Ulun Danu/Jatiluwih/Tanah Lot 275 (Tabanan), Lake Toba 40 (Samosir), Raja Ampat 511, Padar 307 (Manggarai Barat), Borobudur 195 (Magelang), Bunaken 382 (Manado), Harau Valley 63 (Lima Puluh Kota), Belitung 146 (Belitung Timur), Tanjung Puting 329 (Kotawaringin Barat), Derawan 358 (Berau), Tana Toraja 416, Wakatobi 429, Baliem Valley 501 (Jayawijaya), Cenderawasih Bay 485 (Teluk Wondama).
- Five towns (Singaraja, Negara, Ubud, Denpasar, Amlapura) use converted coordinates and verified region ids 281, 274, 277, 282, 280. Denpasar has type `City`, the rest `Town`.
- Five island labels use the Pen centers: SUMATRA `326,408.125`, JAVA `575,634.125`, KALIMANTAN `660,381.125`, SULAWESI `922,442.125`, PAPUA `1383,540.125`.
- Seven guides are ported from `discovery.js`: `bali`, `diving`, `temples`, `shore`, `walks`, `quick`, `quiet`. Guide rows reference the first eight places, so row thumbnails are always available.
- Search results are merged in `src/lib/data/search.ts`: curated Bali/guide/town/place results first, then ranked region results. Selecting a region calls `DiscoveryState.selectRegion`, sets selection and flies to the region bbox. Selecting a place or guide opens the corresponding panel.

## Known limits

- The compact geometry is simplified for CPU picking (0.35 world px tolerance). Pixel-exact picking uses the GPU index texture; the CPU fallback can differ by roughly a pixel at coastlines.
- Wing context outside the 1600x960 atlas is visual only (Natural Earth/Mapzen context from `u_wings`); it never produces a region id. For aspect <= 5/3, the extra vertical area shows analytic ocean, not additional land geography.
- `island` in region metadata is the dominant island by pixel count, not an exhaustive list. Pointer picks pass the exact per-pixel island id; search and library selections use the dominant island, so tide on a multi-island region can cover its main island rather than every outlying islet.
- The approved SVG is display-smoothed ("indicative display boundaries, not a legal survey"); no legal boundary claim is made.
- The source SVG and prototype HTML are never copied into the project or build output. Only derived JSON, textures, shaders and photos are shipped.
