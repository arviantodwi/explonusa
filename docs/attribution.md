<!-- verified against 107c9e7 on 2026-12-20 --> (uncommitted)

# Attribution

This file is the canonical attribution note. The same sources appear in the in-app Credits popover (`CreditsButton.svelte`, data in `src/lib/data/places.ts`). No attribution text is hidden in generated images or shader comments.

## Boundaries and geography

- **BIG BATASWILAYAH, 12 June 2026.** Indonesian regency/city and province boundaries, 38 provinces, 416 regencies and 98 cities. Aggregated through **Wilayah ID** (`https://github.com/dhanyyudi/wilayah-id`, API base `https://wilayah-id-api.dhanypedia.com/api/v1/ogc/features/collections/regencies/items?limit=514&f=geojson`). Codes and names follow **Kepmendagri 2025**; cross-check reference `https://github.com/cahyadsn/wilayah`. The approved display variant applies 20% coast, 10% inland and 0% international quadratic smoothing. It is labelled as indicative display boundaries, not a legal survey.
- **Natural Earth 1:10m admin 0 countries** (`https://www.naturalearthdata.com/downloads/10m-cultural-vectors/10m-admin-0-countries/`): neighbor land context in the home textures and extended land/coast context outside the BIG atlas in the ultrawide wings texture.
- Region code/name mapping was verified against the prototype's `names[]` array and the big-2026 index texture; see `docs/geography.md`.

## Terrain and relief

- **Mapzen Terrain Tiles** (Joerd): `https://github.com/tilezen/joerd/blob/master/docs/attribution.md`. SRTM and GMTED2010 courtesy of the **USGS**. Global ETOPO1 from **NOAA**.
- The approved big-2026 overview, coverage, index, boundary, ultrawide-context, mid-relief and vertical-context textures (11,994,388 bytes total) are unmodified project assets copied from the design repository. The original five textures total 5,620,210 bytes; `mid-relief.png` (5,039,189 bytes) and `vertical-context.png` (1,334,989 bytes) are the round's runtime zoom assets. The QA fixture textures and reference renders under `e2e/fixtures/zoom-qa/` are test-only copies and are not shipped.
- **Ultrawide wings texture (`indonesia-big-2026-ultrawide-context.png`, 2304x1728, 351,976 bytes).** Added by the responsive relief shader outside the selectable BIG atlas. Per the approved responsive shader comments, the context strip holds 768 world units on either side of BIG with **Natural Earth 10m land** and **Mapzen Terrarium z6 relief** shaded at the home light: `R` = signed distance, `G` = fractional land, `B` = relief luminance. It supplies only visual context on `> 2:1` ultrawide viewports; picking never samples or selects it.
- **Mid-relief bake (`indonesia-big-2026-mid-relief.png`, 4096x2458, 5,039,189 bytes).** Approved runtime bake made from Mapzen **Terrarium z7** over the whole BIG home `[0,-64.8,1920,1152]`, using the prototype relief encoder: `R = round(3.6*sqrt(nonnegative metres))`, `G` = sun shading, `B` = ridge amplitude. It is lazy-loaded above 1.12x as the mid terrain fallback until local streamed tiles refine it; it is never fetched at Fit or `z <= 1.12`.
- **Streamed local DEM detail.** Above 1.12x the live worker streams Mapzen Terrarium tiles at z8..z12 through `tiles.ts` using the exact approved EPSG:4326 BIG registration, bounded by field resolution and a 66-tile budget. Tile PNG bytes are decoded exactly in the worker (PNG IHDR/IDAT inflate with `DecompressionStream` plus scanline unfiltering; no Canvas2D color management) so Terrarium's R high-byte elevation encoding is never shifted by browser color conversion/dithering. Missing tiles keep the z7 mid relief; missing mid relief falls back to overview alone. No tile requests are made at Fit or `z <= 1.12`, and no tiles deeper than z12 are requested. A test-only kept set of 28 real z8 Terrarium PNGs for the Tana Toraja 6.5x view (x 209..215, y 128..131) lives under `e2e/fixtures/terrarium-toraja/` for the offline smoothness regression and exact decoder test, and is never shipped.
- **Vertical context (`indonesia-big-2026-vertical-context.png`, 1920x2336, 1,334,989 bytes).** Added by the updated approved responsive-relief and zoom-relief shaders for tall viewports (`u_caps` branch): north/south foreign context only with **Natural Earth 10m land/coast** and **Mapzen Terrarium z5 relief** luminance per the shader comments (`RGB` = coast distance, land coverage, z5 luminance). It is bound in both relief passes, not selectable, and disabled on the 16:9 QA frames.

## Photography

Eight discovery photos are self-hosted in `static/images/discovery/` (464,090 bytes total). They were copied from the prototype's discovery assets and are cropped to fit in cards. Each row links the Commons file page and the licence.

| Place                   | Author               | Licence      | Commons file                                                                                                      | Local file              |
| ----------------------- | -------------------- | ------------ | ----------------------------------------------------------------------------------------------------------------- | ----------------------- |
| Ulun Danu Beratan       | Ferry Pepenk Hidayat | CC BY-SA 4.0 | https://commons.wikimedia.org/wiki/File:Pura_Ulun_Beratan,_Bali.jpg                                               | `ulun-danu-beratan.jpg` |
| Jatiluwih Rice Terraces | Paxson Woelber       | CC BY-SA 4.0 | https://commons.wikimedia.org/wiki/File:Rice_fields_at_Jatiluwih._Bali,_Indonesia.JPG                             | `jatiluwih.jpg`         |
| Tanah Lot               | GeoffClarke          | CC BY-SA 3.0 | https://commons.wikimedia.org/wiki/File:Sunset_at_Tanah_Lot_Temple.jpg                                            | `tanah-lot.jpg`         |
| Lake Toba               | Sophia Guevara       | CC BY-SA 4.0 | https://commons.wikimedia.org/wiki/File:Panoramic_View_of_Lake_Toba_from_Holbung_Hill,_Samosir,_North_Sumatra.jpg | `lake-toba.jpg`         |
| Raja Ampat              | Rolandandika         | CC BY-SA 4.0 | https://commons.wikimedia.org/wiki/File:Piaynemo_Raja_Ampat.jpg                                                   | `raja-ampat.jpg`        |
| Padar Island            | S fan21              | CC BY 4.0    | https://commons.wikimedia.org/wiki/File:Padar.jpg                                                                 | `padar-island.jpg`      |
| Borobudur               | CEphoto, Uwe Aranas  | CC BY-SA 3.0 | https://commons.wikimedia.org/wiki/File:Borobudur-Temple-Park_Indonesia_Stupas-of-Borobudur-02.jpg                | `borobudur.jpg`         |
| Bunaken                 | Matt Kieffer         | CC BY-SA 2.0 | https://commons.wikimedia.org/wiki/File:Loggerhead_Sea_Turtle_in_blue_water_near_Alung_Banua_Reef.jpg             | `bunaken.jpg`           |

Licence links generated by the popover:

- CC BY-SA 4.0: `https://creativecommons.org/licenses/by-sa/4.0/`
- CC BY-SA 3.0: `https://creativecommons.org/licenses/by-sa/3.0/`
- CC BY-SA 2.0: `https://creativecommons.org/licenses/by-sa/2.0/`
- CC BY 4.0: `https://creativecommons.org/licenses/by/4.0/`

The eight landmark pins (Harau Valley, Belitung, Tanjung Puting, Derawan, Tana Toraja, Wakatobi, Baliem Valley, Cenderawasih Bay) have no photograph and no third-party text; their one-line notes were written for this project.

## Fonts

- **Inter Variable** (`@fontsource-variable/inter` 5.3.2) and **Manrope Variable** (`@fontsource-variable/manrope` 5.3.2), both under the SIL Open Font License 1.1. They are bundled locally by Vite from Fontsource woff2 files; no Google Fonts or CDN is used at runtime.

## Icons and logo

- The four-wedge Explonusa mark is drawn from the four Pen path geometries (`src/lib/components/Brand.svelte`), with colors taken from the brand tokens.
- Line icons are inline SVG paths in `src/lib/components/Icon.svelte`, ported from the prototype's inline symbol dictionary and supplemented with search/earth/fit/arrow-up paths in the Lucide line-icon style. No icon package is installed at runtime.

## Shader source attribution

The approved responsive GLSL pair and zoom GLSL pair are the runtime source of truth and keep the credit lines already present in their source comments: "FYyWe, BIG June 2026, 20% coast / 10% inland", "Mapzen ranges and slopes", "JQrJM, BIG June 2026, 20% coast / 10% inland", and the wings/vertical-context notes "Natural Earth 10m land and Mapzen Terrarium z6, shade at the home light" / "Natural Earth 10m land and Mapzen Terrarium z5 luminance". All four shader files are copied byte-for-byte from the approved design source; see `docs/engine.md` for hashes and byte counts. The previous static pair is archived in-repo as superseded reference and is never loaded at runtime.
