# Austria 3D Poly — internal documentation

Vite + Three.js viewer for a square BEV ALS terrain patch in Austria, with orthophoto drape, forest-gated tree instances, DLM buildings, DLM water, and textured sidewalls.

This file is for later fixes and tweaks. It describes the concepts first, then the live methods and constants in source.

## Concept

The app never loads “Austria”. It loads one square window on a fixed LAEA grid whose cell size is the chosen extent, always at 1 m sampling.

1. The user picks a grid cell on the map.
2. That cell is the `sizeM` square in EPSG:3035 that contains the pick. That square is the **hit cell**.
3. The loaded window is that hit cell: 500, 1000, 1500 or 2000 m on a side.
4. BEV DTM and DSM are sampled onto a 1 m grid covering that window.
5. Forest polygons decide where trees may exist. nDOM = DSM − DTM decides height and kind.
6. Ortho, buildings and water are fetched for the same window.
7. Meshes are built in a local metre frame whose origin is the window centre. Y is elevation minus the lowest DTM sample.

The hit cell is the unit of identity. Two clicks inside the same extent cell are the same view, and the same stash key. Changing extent snaps to the extent-sized cell that contains the stored lat/lon.

There is no coarse display grid. Detection uses the cropped 1 m DTM. Display terrain, trees, buildings and sidewalls use that grid after water bowls are carved. Water surfaces drape the uncarved DTM.

Data sources and what they contribute:

| Source | Product | Role |
| --- | --- | --- |
| BEV ALS | DTM 1 m COG | ground height, terrain mesh, water surface, building base |
| BEV ALS | DSM 1 m COG | surface height; with DTM gives nDOM |
| basemap.at | Orthofoto 30 cm tiles | terrain texture, building colour, tree crown tint |
| BFW / INSPIRE | land-use WFS | forest mask |
| BEV DLM | buildings GeoPackage | footprints and heights |
| BEV DLM | water GeoPackage | water polygons |
| OSM | picker tiles | location choice only |

The app does not do photogrammetry, does not download whole national files, and does not persist meshes. It samples remote rasters, queries remote vectors, caches the derived view in IndexedDB, and rebuilds Three.js objects on every Load.

## Run

```text
npm install
npm run dev      # http://localhost:5173/  (strictPort)
npm run build
npm run preview
```

`vite.config.js`: `base: "./"`, port `5173`. `strictPort` means a second Vite instance fails instead of silently moving to another port.

Entry: `index.html` → `src/main.js`. On startup `main.js`:

1. Creates the Three.js viewer on `#view`.
2. Mounts the panel into `#panel-body`.
3. Wires panel toggle, camera, pick, load, slope, visibility.
4. Starts `#debug` watching.

Nothing is fetched until **Load terrain**. The first paint is an empty sky-coloured canvas with the default camera at `(90, 70, 110)`.

There are **no URL query parameters**. The only URL flag is the hash `#debug`.

## Coordinate systems

Concept: the UI speaks lon/lat, the ALS rasters and the 500 m grid live in Austrian LAEA, the DLM vectors live in GK Central, and Three.js wants a local metre frame with Y up. Every loader converts into that local frame before meshing.

| Space | Use |
| --- | --- |
| WGS84 lon/lat | UI pick, OSM picker |
| EPSG:3035 LAEA | extent hit grid, BEV ALS tiles, forest WFS bbox, ortho warp target |
| EPSG:3857 Web Mercator | basemap.at ortho tiles |
| EPSG:31255 GK Central | DLM GeoPackages (buildings, water) |
| Local scene | metres, origin at heightfield centre |

`proj4` definitions live in `src/geo/bev.js`. Helpers: `wgs84ToLaea`, `laeaToGkCentral`, `gkCentralToLaea`.

The snap is done in EPSG:3035, not in lon/lat. Lon/lat degrees are not metres, so a cell would not be square there. A “cell” is an axis-aligned square in LAEA, sized to the current extent:

```text
hitE = floor(east  / sizeM) * sizeM
hitN = floor(north / sizeM) * sizeM
```

The hit cell occupies `[hitE, hitE+sizeM) × [hitN, hitN+sizeM)`.

Transform chain for a DLM ring:

```text
GK Central east/north
  → EPSG:3035 east/north
  → local x = east - centerEast
  → local z = centerNorth - north
```

Local axes (`src/terrain/heightfield.js`, `src/geo/gpkg.js` `ringToLocalGk`):

- `x` = east − `centerEast` (east positive)
- `z` = `centerNorth` − north (south positive)
- `y` = elevation − `hf.zmin` (lowest uncarved DTM sample is y = 0; water bowls can go below that)

Y is shifted so the mesh sits near the origin. Absolute alpine elevations around 2000 m would otherwise put the camera and shadow frustum far from the default Three.js ranges. Water, trees and buildings use the same `zmin` shift.

`sampleHeight(hf, x, z)` bilinear-samples the heightfield in local XZ:

```text
fx = (x + extentX/2) / cellM
fz = (z + extentZ/2) / cellM
```

Out of bounds returns `null`. Trees use this to sit on the terrain. Camera lift uses it to know the ground under the camera.

Heightfield object:

```text
sizeM, cellM, nx, ny, heights Float32Array,
zmin, zmax, originEast, originNorth, centerEast, centerNorth
```

`heights` is row-major, index `j * nx + i`. `cellM` is always 1. `nx = ny = sizeM / 1 + 1` before crop, because both edges of the window are sampled. A 500 m window is 501×501 samples. After `cropHeightfield`, `nx`/`ny` can shrink if DTM coverage is incomplete at the border. `extentX = (nx-1)*cellM`, `extentZ = (ny-1)*cellM`.

Grid row `j = 0` is the north edge (`originNorth`). Column `i = 0` is the west edge (`originEast`). Increasing `j` walks south, which is increasing local `z`.

## Extent grid (`src/geo/bev.js`)

```text
GRID_M     = 500
EXTENTS_M  = [500, 1000, 1500, 2000]
DATASET    = 20250915
TILE_M     = 50000
```

The picker draws the LAEA grid for the current `sizeM`. A click selects that extent cell. `bevExtent` loads exactly that square.

`hitCell(lat, lon, sizeM)` snaps in EPSG:3035. `bevExtent(lat, lon, sizeM)`:

```text
minX = hitE
minY = hitN
maxX = hitE + sizeM
maxY = hitN + sizeM
```

Worked example, default site `47.245083, 11.418067`:

| sizeM | hitE | hitN | minX | maxX | minY | maxY | stash key |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 500 | 4428000 | 2682000 | 4428000 | 4428500 | 2682000 | 2682500 | `4428000,2682000,500,1` |
| 1000 | 4428000 | 2682000 | 4428000 | 4429000 | 2682000 | 2683000 | `4428000,2682000,1000,1` |
| 1500 | 4428000 | 2682000 | 4428000 | 4429500 | 2682000 | 2683500 | `4428000,2682000,1500,1` |
| 2000 | 4428000 | 2682000 | 4428000 | 4430000 | 2682000 | 2684000 | `4428000,2682000,2000,1` |

The stash key uses the **hit cell**. A 1000 m view and a 500 m view of the same click are different keys because `sizeM` is in the key, and because the snap itself uses `sizeM`. Two clicks that fall in the same extent cell share that key.

`cx`/`cy` are the window centre in EPSG:3035. Local scene origin is that centre.

## Scene graph

Concept: lights and camera live on `scene`. Everything that belongs to the loaded tile lives on `root`, so a reload can tear the tile down without touching the viewer.

`createViewer` (`src/scene/viewer.js`) owns `scene` and a `root` group. `main.js` puts these on `root`:

| Object | Name | Built by |
| --- | --- | --- |
| Terrain mesh | (unnamed) | `buildTerrainGeometry` + `createTerrainMaterial` |
| Sidewalls | `sidewalls` | `buildSidewallMesh` |
| Water group | `water` | `buildWater` |
| Scenery group | (unnamed) | trees + buildings |
| Trees | `trees` | `buildTrees` |
| Buildings | `buildings` | `buildBuildings` |

Names matter. Visibility toggles look up `trees` and `buildings` with `getObjectByName`. Water and sidewalls stay visible; there is no UI switch for them.

Reload disposes previous terrain, sidewalls, water, and scenery (`disposeObject` in `main.js`):

1. Remove from `root`.
2. Traverse children.
3. Dispose geometry.
4. Dispose material. Terrain material uses `disposeTerrainMaterial` so the rock map is freed too. Other maps are disposed if present.

A failed load does not dispose the previous tile. The old mesh stays until a later successful `applyLoadedView`.

## UI

Concept: the panel is a thin form over `state` in `main.js`. Some controls mutate the live scene. Others only change what the next Load will request. The panel is rebuilt from `state` on `refresh()`, so a confirmed pick rewrites the lat/lon text.

`index.html` owns the static chrome: canvas, panel shell, status, attribution, debug aside. `panel.js` injects the controls.

### Panel (`src/ui/panel.js`, `index.html`)

Toggle `#panel-toggle`: sits inside `#panel` and shows/hides `#panel-body` plus `#status`. Label is `Panel on` / `Panel off`. The panel shell stays visible so the toggle remains reachable.

| Control | State field | When it takes effect |
| --- | --- | --- |
| Pick location | `lat`, `lon` | Updates coords only. Does **not** load |
| Extent 500/1000/1500/2000 | `sizeM` | On **Load terrain** |
| Load terrain | reads extent from the form | Full load / stash rebuild |
| Steepness ° 0–90 | `slopeDeg` | Immediate shader uniform if a mesh is loaded |
| Trees checkbox | `showTrees` | Immediate `trees.visible` |
| Buildings checkbox | `showBuildings` | Immediate `buildings.visible` |
| Fog checkbox | `showFog` | Immediate `viewer.setFogEnabled` |
| Sun time | `sunTime` | Immediate `viewer.setSun` |
| Top / N | — | Immediate. Calls `viewer.setCameraMode`, then `keepStartCameraAboveTerrain` |
| Export GLB | — | Writes the current scene |

**Load terrain** sits directly under Extent. **Scenery** holds steepness, trees, buildings, fog and sun. **View** holds Top / N and sits under Sun. That block stays `hidden` until the first successful mesh build, then `panel.setSceneryVisible(true)`. **Export GLB** sits under View.

Terrain is always 1 m. There is no resolution control.

Defaults in `main.js`:

```text
lat 47.245083, lon 11.418067
sizeM 500, slopeDeg 50
showTrees true, showBuildings true, showFog false
sunTime midday
```

The app does **not** auto-load on start. During a load, `#status` shows `loading [data-layer NAME]` with cycling `.` `..` `...`. Layers are `stash`, `DTM`, `DSM`, `crop`, `forest`, `ortho`, `buildings`, `water`, `nDOM`, `trees`, `mesh`. Success hides the status. Failure shows `Error: <type> (<human label>)` and leaves that line until the next load.

Load validation:

- `sizeM` in `EXTENTS_M`

Method of a Load click: read `#sizeM` from the form, write it into `state`, then `loadTerrain()`. Lat/lon come from `state`, not from the form, because the picker writes them earlier.

Changing extent or picking a new point does nothing until **Load terrain**. After the mesh exists, steepness, Trees/Buildings, fog and sun apply immediately.

### Location picker (`src/ui/picker.js`)

Concept: picking is a modal map of the LAEA grid for the current extent, not a free lat/lon click. The 3D canvas has no raycast picker.

Method:

1. Append `#picker` overlay and a Leaflet map centred on the current lat/lon, zoom 14, OSM tiles.
2. Draw every `sizeM` cell that overlaps the map view. Cell corners are LAEA squares projected to WGS84, so the grid is not axis-aligned on the OSM tiles.
3. Map click runs `hitCell` with that `sizeM` and selects the cell. The gold fill is that square, which is also the load window.
4. **Use cell** closes the map, writes the hit-cell centre lat/lon into `state`, refreshes the panel.
5. **Cancel**, overlay click, or closing discards the pick.

`sizeM` comes from the panel extent select. 500 draws 500 m cells. 1000 / 1500 / 2000 draw 1000 / 1500 / 2000 m cells.

### Camera / mouse (`src/scene/viewer.js`)

Concept: one perspective camera looks at an orbit target. After load, the target sits on the terrain at the window centre. Preset buttons only move the camera; they do not change the loaded data. The sun stays fixed in the scene; orbit moves the camera.

OrbitControls default mapping: left-drag orbit, right-drag pan, wheel zoom, Shift/Ctrl/Meta + left-drag pan. Damping on. `maxPolarAngle = π * 0.49` keeps the camera from dropping under the target plane. Each frame `keepCameraAboveTerrain` keeps the camera at least 2 m above the terrain, so zoom and pan cannot enter the mesh. Off-mesh, the floor is the block base at Y `-50`.

Camera modes, relative to current `controls.target`:

| Mode | Position |
| --- | --- |
| `north` | target + `(0, 85, 180)` |
| `top` | target + `(0, 280, 0.01)` |

Local `+Z` is south and `-Z` is north. `N` puts the camera south of the target looking north. Top uses `z + 0.01` so the camera is not exactly above the target; that tiny south offset keeps north at the top of the screen.

After a successful load:

1. Target is set to `(0, centerHeight - zmin, 0)`.
2. Camera mode is forced to `north`.
3. `keepStartCameraAboveTerrain`: `viewer.keepCameraAboveTerrain(true)`. Transform the camera into `root` local space, then sample terrain under that XZ. If that sample is missing, throw. If local Y is below terrain Y + 2, lift local Y to that minimum.

Same lift runs after Top / N. The lift exists because a 1000 m or 2000 m tile can put the start camera inside a hillside: north-view Y is only targetY+85, and target Y is the centre ground height.

Viewer constants:

| Constant | Value |
| --- | --- |
| FOV | 55° |
| near / far | 0.2 / 16000 |
| depth | logarithmic |
| fog | `0xd0d0d0`, density `0.0025`, slab Y `0` … cube top, XZ = tile |
| background | `0x8eacc4` |
| pixel ratio cap | 2 |
| max polar angle | `π * 0.49` |
| sun shadow map | 8192, PCFShadowMap, frustum fitted to the tile |
| hemisphere | `0xdde7f2` / `0x5a6348`, 0.72 |
| directional | `0xfff1d0`, 1.75, dist 5000, direction from sun time |
| visible sun | additive glow sprite 420 m at 980 m, scaled with distance, no hard disk, no fog |

The render loop is `requestAnimationFrame`: write the inverse `root` matrix and the camera position in `root` local space into the fog uniforms, `controls.update()`, `keepCameraAboveTerrain(false)`, then `renderer.render`. Resize updates camera aspect and renderer size from the canvas client box.

After load, `setTerrainBlock` sets the fog slab to the tile: XZ = ±half extent, Y = `0` to the cube top `zmax - zmin + 55`. For each fragment the shader measures the camera→fragment ray length inside that slab and uses `1 - exp(-density * length)`. Zooming out lengthens the path; it does not paint the whole mesh one gray. The Fog checkbox writes `uFogOn`. The shadow frustum is fitted to the same tile. Hemisphere 0.82 fills the shadowed sides. `PCFShadowMap` at 8192 filters the texel edges.

`setSun(time)` places the light and glow on world compass axes: `+X` east, `+Z` south. Morning is east at low elevation `(1, 0.42, 0)`. Midday is south `(0, 0.35, 0.55)`. Evening is west at low elevation `(-1, 0.42, 0)`. The sun stays at 5000 m and ignores fog. The glow sprite fades into the sky with no hard edge. Glow size scales with distance so the disk keeps the same apparent size as the old 980 m / 420 m sprite. Shadow camera far is `sunDist + 4000`.

### Debug

Concept: debug is a second column or row, not a console dump. It is off unless the hash is exactly `#debug`.

Method:

- `isDebugMode()` reads `location.hash`.
- `debugLog` no-ops when debug is off, so loaders can call it freely. Timestamps are `HH:MM:SS`.
- `debugDetail` writes an indented fact under the current heading.
- `debugBreak` inserts a blank paragraph gap.
- `debugTimed(label)` logs the heading immediately, then on finish writes optional detail lines and the duration in ceiling seconds.
- `loadTerrain` calls `debugClear()` first, so each Load replaces the previous log.
- The debug panel has a small Copy button that writes the current lines to the clipboard.
- Status text is not mirrored into the debug log.
- `applyDebugLayout` toggles `#app.debug`, shows `#debug-log`, writes `Debug mode on` once, and calls `viewer.resize()` because the canvas box changed.
- Hashchange and window resize both re-apply the layout.

Portrait debug layout is 2fr canvas over 1fr log. Landscape is 1fr log beside 2fr canvas.

Each load step is its own paragraph: timestamped heading, indented facts, ceiling-second duration. Facts include load key, user agent, origin, JS heap when `performance.memory` exists, stash read/write/evict, DTM/DSM tile URLs, tiles/windows/grid/z, holes only if nonzero, coverage trim only if trimmed, crop size, forest WFS URL and feature/mask counts, ortho tile zoom/range/count and size, building/water GPKG URLs, worker HEAD/GET Range facts, `bytesRead` in MB, stash sizes in MB, RTree depth/level counts and ids, nDOM raw/smooth max and ≥2.5 m cells, detect forest/height/peak/kind counts, per-building gable/flat numbers and roof axis, and mesh sizes. A complete stash hit logs `gpkg skipped`. After a successful load the final `Load` paragraph logs `size` in MB: TIFF range bodies, forest WFS bodies, ortho JPEG blobs, and the buildings/water GPKG `bytesRead` delta for that load. A complete stash hit logs `0.00 MB`.

## Load workflow (`loadTerrain` in `src/main.js`)

Concept: Load is a single async pipeline with three entry states. The scene is rebuilt only after the data needed for meshes is in memory. Network work and mesh work are separate: stash hits skip the network, never the mesh rebuild.

```text
validate sizeM
viewKey = hitE,hitN,sizeM,1
read IndexedDB stash
  COMPLETE HIT     → rebuild meshes from stashed rasters / detections / vectors
  DTM/DSM HIT      → skip TIFF fetch, continue from forest
  MISS             → load DTM/DSM, crop, stash heightfields, then the rest
applyLoadedView
```

The expensive identity of a view is the pair `(hit cell, extent)`. Resolution is not part of the live UI; the key still ends in `,1` so older 1 m records keep hitting.

Data dependencies:

```text
DTM ──┬── coverage crop ── DSM crop
      ├── forest mask ──────────────┐
      ├── ortho                     │
      ├── buildings                 │
      ├── water                     │
      └── nDOM(DTM, DSM) + mask ────┴── detections
```

Forest, ortho, buildings, water and nDOM do not depend on each other. After the cropped DTM/DSM are ready, the loader runs those five jobs with `Promise.all`. Status text is `sources` for that group. Debug still times each job on its own. Detection waits for nDOM and the forest mask.

### Stash hit vs miss

A complete stash hit **does not** re-run forest WFS, ortho tiles, DLM queries, nDOM, or detection. Tree kind/height changes in `detect.js` stay invisible until the stash key misses or the record is incomplete.

A DTM/DSM-only hit reuses the cropped 1 m heightfields and continues with forest, ortho, buildings, water, and detection. That happens when a previous load stored the rasters and then failed later.

To force redetect: change location to another extent cell, change extent, or delete the IndexedDB database `austria-3d-poly`.

Stash stores **detections and source data**, not Three.js meshes. Mesh tweaks in `trees.js`, `sidewalls.js`, `water.js`, `waterCarve.js`, `buildings.js`, materials, etc. apply on the next Load even on a stash hit, because `applyLoadedView` rebuilds meshes every time.

A complete hit reconstructs ortho with `orthoFromImage(fineDtm, ImageData)`. Buildings and water polygons are already in local XZ, so they do not need the GeoPackage again.

### Miss path order

1. `loadBevHeightfield` DTM at **1 m**
2. `loadBevSurfacefield` DSM at **1 m**
3. `dtmCoverageBounds(fineDtm)` then crop DTM and DSM
4. **`writeView` of `fineDtm` + `fineDsm` immediately**
5. In parallel: `loadForestMask`, `loadOrtho`, `loadBuildings`, `loadWaterPolygons`, `buildNdom`
6. `detectTrees(fineDtm, ndom, forest.mask)`
7. `writeView` of the complete record
8. `applyLoadedView`

DTM is loaded before DSM because coverage crop is computed from the DTM. DSM is cropped to the same bounds so nDOM stays aligned. The early stash is intentional: TIFF download is the slow, failure-prone step, and a later WFS/tile/GPKG error should not force another ALS fetch.

Detection uses the cropped 1 m DTM. Display terrain, trees, buildings and sidewalls use the carved copy. Water drapes the uncarved DTM.

Errors are caught in `loadTerrain`. `#status` shows `Error: <type> (<human label>)`. The raw message goes to `console.error` and the debug log as a `Load failed` paragraph. A failed load has no closing `Load` duration paragraph.

### `applyLoadedView`

Concept: this is the only place that turns loaded data into GPU objects. Both stash hits and fresh loads end here.

Disposes old objects, then:

1. Carve water bowls into a copy of `natural`
2. Terrain geometry from the carved grid + ortho DataTexture
3. Sidewalls from the carved grid
4. Water from uncarved `natural` + carved grid + stashed/fetched polygons
5. Trees from the carved grid + detections (tree XZ is local; Y from `sampleHeight(carved, ...)`)
6. Buildings from the carved grid + polygons + ortho
7. Apply Trees/Buildings visibility
8. Reset camera as above
9. Hide `#status`. Debug logs a `View` paragraph with extent and z range

`loadedHf` stays the uncarved `natural` so camera lifts sit above the water surface, not the bowl floor. `loadedView.natural` is the carved grid so a GLB pack matches the terrain mesh.

If coverage crop shrinks the tile, the debug view extents are the cropped size, not the requested `sizeM`.

## BEV ALS raster read

Concept: BEV publishes 1 m DTM and DSM as Cloud Optimized GeoTIFFs, one file per 50 km LAEA tile. The app never downloads a whole 50 km file. It opens the COG, reads the pixel window that covers the view, and resamples that window onto the local 1 m grid.

DTM is bare-earth elevation. DSM is the surface, including canopy and buildings. Their difference is the canopy/object height used later.

Tile URL:

```text
https://data.bev.gv.at/download/ALS/{DTM|DSM}/20250915/ALS_{kind}_CRS3035RES50000mN{n}E{e}.tif
```

`n`/`e` are the south-west origin of the 50 km tile, floored to 50 000 m. A 2000 m window can still sit inside one 50 km tile, or straddle two if the hit cell is near a tile edge. `tilesForBounds` walks every 50 km origin that overlaps the padded window.

Method of `loadBevGrid`:

1. `bevExtent` gives `minX,maxX,minY,maxY`.
2. Pad by 4 m so bilinear sampling at the border has neighbours.
3. Open each overlapping COG with geotiff `fromUrl`. Handles stay in `tiffCache` for the page lifetime.
4. `readTileWindow` intersects the request with the image bbox, converts that to a pixel window with 1 px extra, reads band 0, and replaces NoData with `NaN`.
5. Allocate `nx = ny = sizeM / cellM + 1`. For each grid node, convert `(i,j)` back to LAEA east/north and bilinear-sample the first window that returns a finite value.
6. `fillHoles`: 8 passes, 4-neighbour mean, a hole fills only if ≥ 2 finite neighbours.
7. Compute `zmin`/`zmax` from remaining finite samples. If none remain, throw.

Bilinear sample uses the four neighbouring pixels. If any of those four is non-finite, the sample is `NaN`. That is why the request is padded: the border nodes still need a full 2×2 neighbourhood.

NoData test: non-finite, equal to GDAL NoData, or outside `[-1000, 5000]`.

TIFF fetch: `withFetchProgress` requires `Content-Length` and an exact body length. geotiff uses `fetch` internally; the wrapper intercepts those calls for one window read. There is no percent UI.

### Coverage crop

Concept: the requested square is a planning window. The mesh is only built where the DTM is actually complete. DSM is forced onto the same rectangle so every DTM cell has a matching DSM cell.

ALS coverage is not guaranteed to fill the requested square, especially near the national border or tile gaps.

`dtmCoverageBounds` method:

1. Start with the full grid.
2. While the north row still has a gap, drop it. Same for south, west, east.
3. If nothing remains, throw `No BEV DTM coverage in this extent.`
4. Scan the remaining rectangle. Any interior gap throws `Gaps in the BEV DTM grid, choose another extent.`
5. Convert the surviving `i`/`j` range back to LAEA bounds.

`cropHeightfield` copies that rectangle and refuses leftover NaNs. It also recomputes `zmin`/`zmax` and the local centre from the cropped origin. Forest, ortho, DLM queries and the terrain mesh all use this cropped rectangle, so a border hole can make the loaded square smaller than the requested extent.

## Forest mask (`src/geo/forest.js`)

Concept: nDOM alone would plant trees on buildings, rock outcrops and isolated tall objects. The forest mask is a land-use gate. A cell can become a tree only if its centre lies inside a forestry polygon. The mask is not a canopy height product.

WFS:

```text
https://haleconnect.com/ows/services/org.1037.63590ee1-ed40-4c0d-b3ab-50e60af80522_wfs
typeNames=elu:ExistingLandUseObject
bbox=minX,minY,maxX,maxY,EPSG:3035
srsName=EPSG:4326
outputFormat=application/geo+json
count=1000
startIndex=0,1000,...
```

The bbox is the cropped DTM rectangle in EPSG:3035. The response geometry is requested in WGS84. The service `CountDefault` is 1000, so the loader pages with `startIndex` until a page returns fewer than 1000 features.

A feature is forest if `hilucsPresence.HILUCSPresence.orderedList.href` or `specificLandUse.href` contains `forestry` (case-insensitive). Other land-use features in the same bbox are ignored. The live BFW Waldkarte currently emits only forestry features.

Method:

1. Fetch every GeoJSON page for the bbox.
2. Keep forestry features, convert Polygon / MultiPolygon rings from lon/lat to LAEA.
3. For every 1 m row, intersect the cell-centre scanline with every ring edge, sort the hits, and fill even-odd spans onto the cell centres.
4. Write `1` or `0` into a `Uint8Array` of length `nx*ny`.

The scanline test is in LAEA metres, same CRS as the DTM cell centres. A cell is forest if its centre east lies inside a filled span.

## Orthophoto (`src/geo/ortho.js`)

Concept: the terrain colour comes from the basemap.at orthophoto, not from elevation tinting. The loader fetches the z19 Web Mercator tiles that cover the cropped window, then warps them onto the LAEA heightfield image. The terrain mesh drapes that image as a texture. Buildings and trees still sample the same image.

Tile URL:

```text
https://mapsneu.wien.gv.at/basemap/bmaporthofoto30cm/normal/google3857/{z}/{y}/{x}.jpeg
z = 19
tile = 256×256 JPEG
```

The path order is `{z}/{y}/{x}`. A missing tile, a non-image body, or a size other than 256×256 throws.

Method:

1. Convert the four heightfield corners from EPSG:3035 to WGS84, then to z19 pixels. Fetch every tile in that range, padded by one tile for bilinear sampling. At most 32 tile requests run at once.
2. For each tile, project the three tile corners mercator → WGS84 → LAEA → output pixels and draw the tile with that affine transform.
3. Read the canvas as `ImageData`.
4. `orthoFromImage` returns `{ sample, image }`. `sample(x,z)` maps local XZ to pixel UV and bilinear-reads RGB in 0–1.

Output size stays:

```text
WIDTH=HEIGHT=min(8192, round(extent / 0.2))
```

```text
u = (x + extentX/2) / extentX * (width  - 1)
v = (z + extentZ/2) / extentZ * (height - 1)
```

A 500 m tile writes 2500 px. A 2000 m tile hits the 8192 cap, about 0.24 m per pixel. Buildings and trees reuse the same sampler. The raw `image` is what the stash stores. A complete hit whose ortho is smaller than `orthoPixelSize` is treated as incomplete, so an old 1024 image is fetched again.

## DLM GeoPackages (`src/geo/gpkg.js`, `gpkgWorker.js`)

Concept: buildings and water are national vector datasets stored as SQLite GeoPackages. Downloading the whole file would be huge. The app treats the remote `.gpkg` as a SQLite database and pulls only the pages needed for an RTree bbox query.

Method of open:

1. `openGpkg(url)` wraps the sql.js worker URL.
2. `createDbWorker` starts `sql.js-httpvfs` with `serverMode: "full"` and `requestChunkSize: 65536`.
3. The custom worker (`gpkgWorker.js`) patches `XMLHttpRequest`, then `importScripts` the real sqlite worker. HEAD must return 2xx, a Content-Length, `Accept-Ranges: bytes`, and no gzip/br encoding. GET must send `Range: bytes=from-to` of at most 5 MiB, return **206**, a matching `Content-Range`, and a body whose length equals the requested range. Status 200 or a larger body throws. The requests are synchronous worker XHRs, so a server that ignores Range still delivers the body before that throw. With `#debug`, the worker posts HEAD/GET status, Range, body size, Content-Range, and a FULL BODY flag when status is 200.
4. Buildings and water each keep one `dbPromise` for the page lifetime.

RTree method:

1. Read node 1. Depth is the first big-endian `uint16`.
2. Each node stores `ncell` at byte 2, then 24-byte cells: `int64 id`, then `float32 minX,maxX,minY,maxY`.
3. Walk level by level. Collect every overlapping child `nodeno` of the current level, then load those nodes with one `WHERE nodeno IN (...)`.
4. At depth 0 the overlapping ids are feature ids. Query the feature table with `WHERE id IN (...)`.

The sql.js WASM build has no RTree virtual table, so the node tables stay the query path.

That is a bbox filter only. A feature whose envelope overlaps the window can still clip away to nothing later.

Geometry method:

- Blob must start with `GP`.
- Flags byte gives envelope size and an empty-geometry bit. Empty returns `[]`.
- Payload is WKB. Polygon type 3 and MultiPolygon type 6 are accepted. Z/M variants are recognised; Z is skipped by using a 24-byte stride, and only XY is kept.
- Other types throw.

Local conversion: GK Central → LAEA → local XZ using `hf.centerEast` / `hf.centerNorth`. Query bounds: the four LAEA corners of the heightfield, converted to GK, then min/max. The conversion is needed because DLM geometry is stored in GK Central while the view window is defined in LAEA. A LAEA axis-aligned square is not axis-aligned in GK, so the GK query box is the AABB of the four converted corners and can be slightly larger than the true window.

### Buildings (`src/geo/buildings.js`)

```text
https://data.bev.gv.at/download/DLM/DLM_20260323/DLM_8000_BAUWERK_20260323.gpkg
table  BWK_8100_BAUWERK_F
rtree  rtree_BWK_8100_BAUWERK_F_geom_node
fields id, geom, HOEHE_OBJEKT_MEDIAN, HOEHE_OBJEKT_MAX
```

- `heightM` = median. Missing or ≤ 0 throws.
- `maxM` = max if finite, > 0, and ≥ median; otherwise `maxM = heightM`.

Median is treated as the typical object height. Max is treated as ridge height when it is actually higher. The loader returns plain objects `{ id, heightM, maxM, polygons }` with rings already in local XZ. That is the stash shape.

### Water (`src/geo/water.js`)

```text
https://data.bev.gv.at/download/DLM/DLM_20260323/DLM_5000_BODENBEDECKUNG_20260323.gpkg
table  BOD_5300_WASSER_F
rtree  rtree_BOD_5300_WASSER_F_geom_node
F_CODE in {5301, 5302, 5311}
```

The RTree can return other water-related codes from the same table. Those rows are skipped, not thrown. Kept features become `{ id, polygons }` in local XZ.

## Tree detection (`src/veg/detect.js`)

Concept: a tree is a local peak of canopy height inside forest. The detector never looks at RGB. It looks at how far the surface sits above the ground, then keeps one peak per neighbourhood so a single crown does not become a cluster of instances.

Requires `hf.cellM === 1`. DTM and DSM must be the same cropped 1 m grid.

### nDOM

```text
raw  = max(0, DSM - DTM)
nDOM = 3×3 mean of raw
```

Negative differences are DSM/DTM noise and are clamped to 0. The 3×3 mean uses only in-bounds neighbours, so edge cells average fewer samples. Debug logs raw max, smoothed max, and how many cells are ≥ 2.5 m.

### Peak test

A cell is a candidate only if all of these hold:

- forest mask is 1
- smoothed height ≥ **2.5 m**
- smoothed height ≤ **50 m** (taller peaks are poles, antennas, and similar)
- it is a local maximum in radius **3**, i.e. a 7×7 window
- it is at least 4 cells from the grid border, so that window is complete

`isLocalMax` rejects the cell if any neighbour is higher. If a neighbour has the same height, the cell with smaller `j`, then smaller `i`, wins. A flat plateau therefore yields one peak, not a blob of duplicates.

Radius 4 means two accepted trees are at least about 5 m apart. Dense forest therefore under-counts stems; the mesh is a canopy proxy, not a stem map.

### Kind

```text
height ≤ 4 m                         → shrub
else if height - ringMean > 1.2 m    → evergreen
else                                 → deciduous
```

`ringMean` is the 5×5 neighbourhood excluding the centre. A pointed conifer stands well above its ring. A broad deciduous crown is closer to its neighbours, so the difference stays small. Shrubs skip the pointed test: anything 2.5–4 m is a shrub even if it is peaky.

Yaw: `((i * 12.9898 + j * 78.233) % 1) * 2π`. Same cell always gets the same yaw.

Detection record:

```text
{ x, z, heightM, kind, yaw }
```

`x`/`z` are local coordinates of the 1 m cell:

```text
x = -((nx-1)*cellM)/2 + i*cellM
z = -((ny-1)*cellM)/2 + j*cellM
```

Height is the smoothed nDOM value, not DSM elevation.

Debug logs forest cells, cells ≥ 2.5 m, cells > 50 m, rejected non-peaks, peak count, pointed peaks above 4 m, then shrub/evergreen/deciduous counts and the height range.

Because detections are stashed, changing any threshold above requires a stash miss or deleting `austria-3d-poly`.

## Tree meshes (`src/veg/trees.js`)

Concept: thousands of trees cannot be separate Mesh objects. Each kind has a small prototype. The prototype is baked into one geometry per part, then drawn with `InstancedMesh`. A 1000 m forest tile can have several thousand detections; instancing keeps that to a handful of draw calls.

Each detection becomes one scaled instance of a prototype. The prototype is authored in metres at a nominal height. Scale is `heightM / protoH`, so the world height matches the detected nDOM height if the prototype top equals that constant.

Prototype heights used as the scale denominator:

| Kind | Constant | Prototype height |
| --- | --- | --- |
| evergreen | `EVERGREEN_H` | 5.1 |
| deciduous | `DECIDUOUS_H` | 3.85 |
| shrub | `SHRUB_H` | 1.95 |

Instance method:

1. Build the three prototypes as Groups of Meshes.
2. `bakeParts`: apply each mesh world matrix into a cloned geometry, keep the material, mark crown vs trunk.
3. For each detection, skip if `heightM > 50` or if the stem is closer than `5` m to the tile edge, otherwise sample terrain Y, subtract `zmin`, compute scale and keep yaw. Sample the already-loaded ortho once at the stem XZ, then multiply RGB by `CROWN_GREEN` `[0.55, 1.35, 0.45]` and clamp to 1 so the crown reads greener than the raw photo. Deciduous crowns then lift luminance to at least `0.22` if they would be too dark. Evergreen crowns cap luminance at `0.42` if they would be too light. Hue is kept by scaling RGB.
4. For each kind with instances, create one `InstancedMesh` per baked part.
5. Write a matrix: position, yaw around Y, scale.
6. Crown parts keep a white shared material and take the ortho RGB through `instanceColor`. The RGB is applied as sRGB, same as building colours. Trunks stay the shared brown. No extra WMS call, no per-tree material.

Alpine rule: if `hf.zmin > 1700` (`ALPINE_MIN_M`), crown parts scale XZ by `0.6` (`ALPINE_CROWN`). Trunks keep full `item.scale`. Y scale is never alpine-shrunk, so height still matches nDOM. The whole tile uses one `zmin`; there is no per-tree elevation test.

`bakeParts` marks a part as crown when geometry type is **not** `CylinderGeometry`.

### Evergreen prototype

- Trunk: cylinder r 0.12–0.18, height 1.6, y = 0.8, colour `0x5a4636`
- Four cones, 6 sides: radius `1.35 - i*0.22`, height 1.7, y = `1.7 + i*0.85`, crown material white, tinted per instance from ortho

The top cone reaches about `1.7 + 3*0.85 + 0.85 = 5.1`, which is why `EVERGREEN_H` is 5.1.

### Deciduous prototype

- Trunk: cylinder r 0.14–0.20, height **1.7**, y = **0.85**, colour `0x5c4a3a`
- Four icosahedron blobs, `scale.y = 0.85`, crown material white, tinted per instance from ortho

```text
[x, y, z, r]
[ 0.0, 2.6,  0.0, 1.50]
[ 0.7, 2.3,  0.2, 1.10]
[-0.6, 2.4, -0.3, 1.15]
[ 0.1, 3.0, -0.5, 1.00]
```

Lowest blob bottom is about `2.3 - 1.1*0.85 = 1.365`, so the crown overlaps the 1.7 m trunk. Top of the highest blob is about `3.0 + 1.0*0.85 = 3.85`, matching `DECIDUOUS_H`.

### Shrub prototype

Same deciduous blob layout, shifted +0.5 in Y in the source table, then:

- radius and XZ offsets × `SHRUB_DIAM` (0.7)
- no trunk
- group shifted so the lowest blob bottom sits on y = 0

The shrub is the deciduous crown, smaller in diameter, sitting on the ground. `SHRUB_H` 1.95 is the authored height after that ground shift.

One `InstancedMesh` per prototype part. Empty kinds are skipped. Group name `trees`. All tree meshes cast and receive shadows.

If you change prototype geometry, update the matching `*_H` so detected height still maps to world height. If you add a non-cylinder trunk, update `bakeParts` crown detection.

## Terrain mesh and drape

Concept: the terrain is a regular heightfield mesh, not a TIN. Colour is the orthophoto RGB. Relief comes from the live hemisphere and directional sun, plus cast shadows.

`buildTerrainGeometry` method:

1. For each sample `(i,j)`, write local `x,z` and `y = height - zmin`.
2. Write UV `(x + halfX) / extentX`, `(z + halfZ) / extentZ`.
3. For each cell, emit two triangles `(a,c,b)` and `(b,c,d)`.
4. Compute vertex normals and a bounding sphere.

There is one vertex per 1 m sample, so a 500 m window is 501×501 = 251001 vertices before crop. A 2000 m window is 2001×2001, about 4 million vertices.

`createOrthoTexture` (`src/terrain/drape.js`) builds a `DataTexture` from the ortho `ImageData`. `colorSpace` is sRGB, `flipY` is false so V=0 stays the north edge. The terrain shader multiplies the draped ortho by `1.12` and clamps to 1. Tree and building samples still use the raw ortho RGB.

The terrain receives shadows and does not cast them. Trees and buildings cast. The visible sun glow does not.

### Rock-on-steep shader (`src/terrain/material.js`, `rockTexture.js`)

Concept: an orthophoto is a top-down image. On a cliff it stretches into vertical streaks. Above a slope threshold the shader throws the ortho away and uses a procedural rock texture projected from three axes.

`MeshStandardMaterial` with the ortho map. `onBeforeCompile` injects local position and local normal varyings. In the fragment shader, after the map and colour fragments:

```text
slope = acos(clamp(normal.y, -1, 1))
if slope >= slopeMin:
    replace albedo with triplanar rock
```

Triplanar method:

1. `blend = abs(normal)^4`, then normalise so the three weights sum to 1.
2. Sample the rock map at `localPos / 12` on YZ, XZ and XY.
3. Mix those three samples with the blend weights.

`ROCK_TILE_M = 12` means the 512² texture repeats every 12 m. `createRockTexture` builds that canvas from warped fBm, grain, ridged cracks and weak strata, then tints it warm grey.

`setTerrainSlope` writes `uSlopeMinRad` live. If the shader has not compiled yet, the value is stored on `userData` and picked up at compile. No reload is needed.

`customProgramCacheKey` is `terrain-rock-slope-ortho` so Three.js does not reuse a stock standard-material program.

## Sidewalls (`src/terrain/sidewalls.js`)

Concept: the terrain mesh is an open sheet. Sidewalls close the four edges down to a common base so the tile reads as a solid block. The visible face is a painted soil/rock column, not a continuation of the orthophoto.

### Geometry method

1. Find the lowest mesh Y and set `baseY = minY - 50`.
2. Walk each edge north → east → south → west. Edge order is chosen so the strip faces outward.
3. Place each edge sample on the same XZ as the matching terrain-edge vertex, so the skirt top is the terrain rim.
4. For each edge sample, emit four vertices at the same XZ:
   - top of terrain
   - soil bottom = `max(baseY, topY - 220)`
   - soil bottom again
   - base
5. UV: soil band uses `v=1` at the top and `v=0` at 220 m down. The lower band uses `v=0.28` to `0.02`, a slice of the same canvas that reads as rock.
6. Between neighbouring edge samples, emit two quads: soil quad and rock quad.

The duplicated soil-bottom vertices exist so the soil and rock bands can have different V ranges without interpolating through the unused middle of the texture.

Horizontal U is distance along the edge divided by 160 m, with `RepeatWrapping`.

### Texture method

The soil texture is a 1024×1024 canvas filled per pixel at mesh-build time. X is along the wall, Y is depth. Depth in metres is `(y / 1023) * 220`.

For each pixel:

1. Compute undulation from two wrapped value-noise octaves. Result is in `[-1, 1]`.
2. Topsoil ends at `2.9 + undulation*0.35`.
3. Otherwise walk the underground layers, each thickness scaled by `1 + 0.2*undulation`.
4. Add grain: stony layers `(n-0.5)*8`, topsoil `(n-0.5)*16`.
5. If the layer is stony and the island noise is above the cut, add Voronoi stone shade. If it is an island, add a weak island tone and no stones.

```text
BASE_UNDER_MIN_M = 50     # base is 50 m below the lowest mesh Y
TEXTURE_DEPTH_M  = 220    # painted soil column
TEXTURE_TILE_M   = 160    # horizontal repeat
TEX_W            = 1024
TOP_SOIL_M       = 2.9
TOP_SOIL_RGB     = [156, 128, 92]
ROCK_V_TOP       = 0.28
ROCK_V_BOTTOM    = 0.02
```

Underground layers, top to bottom, nominal thickness and RGB:

| Layer | thickM | rgb | pattern |
| --- | --- | --- | --- |
| topsoil | 2.9 ± 0.35 undulation | 156,128,92 | grain only, no stones |
| 1 | 16.8 | 186,168,140 | stones + islands |
| 2 | 26.4 | 112,110,106 | stones + islands |
| 3 | 42.0 | 132,138,142 | stones + islands |
| 4 | 146.1 | 168,176,180 | stones + islands |

Layer 1 is the light-brown stony layer. Layers 2–4 are the grey rock layers.

Voronoi method: pick cell size 32 or 64 from a layer hash, warp the lookup with noise, search the 3×3 neighbouring cells for the nearest jittered site, use the site hash as a light/dark tone, darken if the distance-to-site is large enough to be a crack.

Island method: three wrapped noise octaves. A pixel is an island if that noise is below a cut that itself varies slowly across the texture. Islands exist so the stone pattern does not tile uniformly.

Noise wrap periods are divisors of 1024 (`128, 64, 256, 32`), so the texture repeats cleanly in U.

If the skirt is deeper than 220 m, the extra depth is the rock UV slice, not more soil layers. Sidewalls receive shadows and do not cast them.

Changing layer constants needs a reload, not a shader tweak. Sidewall build is CPU-heavy on 1500/2000 m tiles because the canvas is filled per pixel. Debug timings on a 1000 m tile have shown this step taking longer than the terrain mesh itself.

## Water bowls (`src/terrain/waterCarve.js`)

Concept: ALS DTM over water is the water surface, not a bed. Display terrain is a copy of that grid with a bowl carved under every DLM water polygon, then the water mesh fills the bowl.

Constants: depth `2` m, bank slope `45°`. On the 1 m grid that is `drop = min(2, distToShore)`.

Method:

1. Copy `hf.heights`. Keep the original `zmin` / `zmax`, so Y = 0 stays the uncarved lowest DTM sample. Bowl floors can sit below Y = 0.
2. For each water polygon, reject rings with fewer than 4 points.
3. For each 1 m cell, if the centre lies inside the **unclipped** rings (holes excluded), measure distance to the outer ring and any hole rings.
4. Lower that cell by `min(2, dist)`. Overlapping polygons keep the larger drop.

Distance uses the unclipped rings. The tile AABB is not a shore: a river or lake that continues past the sidewall stays 2 m deep at the cut. `clipPolygonToTerrain` is only for the water mesh.

A channel narrower than 4 m never reaches the 2 m floor. The stash still stores the original ALS heights.

## Water (`src/struct/water.js`)

Concept: DLM water is a 2D polygon. After the bowl carve, each polygon becomes a draped surface on the uncarved DTM, so lakes follow their shore heights and rivers follow the channel.

Method, for each polygon of each water feature:

1. Reject rings with fewer than 4 points.
2. Clip to the terrain AABB. If the outer ring clips away, skip.
3. Densify every clipped edge that lies on the tile AABB to the 1 m terrain samples, so the water rim follows the same polyline as the sidewall and the cut face.
4. Build `ShapeGeometry` from those rings, rotate `-90°` around X so the shape lies in XZ.
5. For each vertex, `sampleHeight` the uncarved DTM and write `y = height - zmin + WATER_LIFT_M`. A vertex outside the grid throws.

`ShapeGeometry` vertices sit on the rings only. Interior water height is the triangulation across those shore/bank samples. `WATER_LIFT_M = -0.2` drops the surface 20 cm below the uncarved DTM.

Where a water polygon crosses a tile edge, a vertical cut face closes the ditch on the sidewall plane. Top Y is the same draped water height. Bottom Y is the carved bed. The strip is clipped to the unclipped rings, so a shore that crosses the edge stops at the polygon. The piece is then clipped again to where the lifted water is above the bed, because `-0.2` m puts the sheet under the bed until the bowl is deeper than 20 cm.

Top surfaces use colour `0x2f6f9a`, roughness 0.18, metalness 0.08, opacity 0.82, transparent. Cut faces use the same colour and the same shading, opacity `0.4`. They receive shadows.

Debug logs both the stashed feature count and the number of water meshes actually built. Those can differ when clipping drops a polygon that only grazed the tile. A cut-face mesh is added when any tile edge crosses water.

## Buildings (`src/struct/buildings.js`)

Concept: a building is a footprint extruded from the lowest terrain sample under that footprint, not from a shared ground plane. On a slope the downhill wall is taller, so the volume stays buried on the uphill side instead of floating.

Each clipped footprint:

- Ground Y = minimum sampled terrain height on the footprint vertices, minus `zmin`
- Colour = ortho sample at the outer-ring centroid
- `rise = maxM - heightM`
- `eavesGableM = 2 * heightM - maxM`
- Gable roof if `rise > 1` **and** `eavesGableM > 0`
- Walls extruded to eaves height (`eavesGableM` if gable, else `heightM`)

`eavesGableM = 2 * median - max` assumes the median sits halfway between eaves and ridge. If max is only slightly above median, or the implied eaves would be ≤ 0, the building stays a flat-topped extrusion at median height.

Gable method:

1. `minAreaObb`: try every footprint edge as a candidate axis, keep the orientation with the smallest bounding-box area. The long axis of that box is the ridge direction.
2. Intersect the ridge line through the OBB centre with the footprint. Keep the first and last hits.
3. Insert those hits into the ring if they are not already vertices.
4. Split the ring into two chains, one on each side of the ridge.
5. Triangulate each chain in XY. Vertex height is `maxM` on the ridge and falls linearly to eaves at the wall, using distance from the ridge axis divided by OBB half-width.
6. Add gable-end faces where a wall edge rises above eaves.

Walls are `ExtrudeGeometry` of the footprint shape, depth = eaves height, then rotated into Y-up. Roof and walls share the ortho-sampled colour. Both cast and receive shadows.

Holes in footprints are kept on the wall extrusion via `shapeFromPolygon`. The gable roof uses the outer ring only.

Debug logs each footprint: id, gable or flat, median, max, eaves, rise, ground, Y, ring length. Gables also log ridge axis, half-width, and OBB centre. A clip that drops the footprint logs a skip. The mesh summary logs footprint, built, gable, flat, and skipped counts.

## Polygon helpers (`src/geom/polygon.js`)

Concept: loaders return rings that may extend past the tile. Meshing those rings would draw buildings and water outside the sidewalls. Clip first, then build shapes.

Clip method: Sutherland–Hodgman against the four sides of `[-halfX, halfX] × [-halfZ, halfZ]`. Each ring is opened, clipped, and closed again. The outer ring is clipped first. If fewer than 4 closed points remain, the whole polygon is dropped. Holes are clipped independently and kept only if they still have 4 points.

Other helpers:

- `openRing` / close: DLM rings may or may not repeat the first point.
- `pointInPolygon`: even-odd, outer minus holes. Bowl carve uses this to decide which cells drop.
- `distanceToPolygonBoundary`: min distance from a point to any ring edge, holes included.
- `polygonBounds`: AABB of the outer ring.
- `shapeFromPolygon`: Three.js `Shape` lives in XY. Local Z is written as `-z` so that a later `rotateX(-90°)` lands the footprint on XZ with the original Z sign. Outer ring is forced CCW, holes CW.

## Stash (`src/geo/stash.js`)

Concept: the stash is a per-browser IndexedDB cache of view records. It exists so a second Load of the same hit cell and extent does not re-download ALS, forest, ortho or DLM. It is not a project file and it is not shared across browsers.

```text
IndexedDB  austria-3d-poly
store      views
keyPath    key
MAX_BYTES  512 MiB
```

Key:

```text
`${hitE},${hitN},${sizeM},1`
```

Example for the default site, 500 m: `4428000,2682000,500,1`.

Two write stages:

1. After crop: `fineDtm` + `fineDsm` only.
2. After detection: complete record with `forestMask`, `orthoImage`, `buildings`, `waters`, `treeDetections`. `natural` is stored as `null`.

`viewHasTerrain` is true when both heightfields exist. `viewIsComplete` also requires forest mask, an ortho image at least `orthoPixelSize` wide, and the three arrays. Empty building/water/detection arrays still count as complete. A complete hit rebuilds meshes only. A terrain-only hit, or a hit whose ortho is too small, skips TIFF fetch and continues from forest.

Read method: open DB version 1, get by key, revive typed arrays. IndexedDB may return plain arrays after structured clone; `Float32Array`, `Uint8Array` and `Uint8ClampedArray` are rebuilt when needed. A missing forest mask or ortho image is left missing so a partial record stays partial.

Write method: stamp `savedAt` and `bytes`, evict if needed, `put` the record. Eviction sorts by `savedAt` ascending and deletes oldest records until `total + incoming ≤ 512 MiB`. The incoming key is not counted twice if it already exists.

Byte estimate uses raw typed-array lengths plus `JSON.stringify` of buildings, waters, and detections. The ortho `ImageData` dominates: 2500² is about 24 MiB, 8192² is 256 MiB. A 2000 m complete record therefore sits near the 512 MiB cap and will evict older views. The DTM/DSM-only write is about 8 MiB at 1000 m, because each 1001×1001 Float32 grid is about 4 MiB.

## Status and fetch wrappers

Concept: the panel status line names the current data layer. Debug records timings and numbers. There is no percent progress. The dots cycle every 400 ms. Long builders yield to the event loop about every 40 ms so that timer can run while the mesh is built.

| Helper | File | Role |
| --- | --- | --- |
| `withFetchProgress` | `src/geo/fetchProgress.js` | Temporarily replaces `window.fetch` during one TIFF window read |
| `setLoading` / `setError` / `clearStatus` | `src/main.js` | Panel status only |
| `yieldIfDue` / `yieldToUi` | `src/ui/yieldUi.js` | Lets the status-dot timer run during long builds |

TIFF method: geotiff uses `fetch`. The wrapper swaps `window.fetch`, reads `Content-Length`, streams the body, rebuilds a `Response`, and restores the original `fetch` in `finally`. Missing length, missing body, or a length mismatch throws. That is strict on purpose: a truncated COG window would otherwise become silent NaNs.

`withFetchProgress` is not re-entrant. Overlapping TIFF reads would clobber `window.fetch`. The current loader awaits DTM then DSM, so they do not overlap. Forest and ortho use plain `fetch` and do not go through this wrapper.

## File map

Data flow, left to right:

```text
picker/panel
  → main.loadTerrain
    → stash.read
    → bev DTM/DSM → crop → stash.write partial
    → forest / ortho / buildings / water
    → detect
    → stash.write complete
    → applyLoadedView
      → water bowl carve
      → heightfield + drape + material
      → sidewalls
      → water / trees / buildings
```

| Path | Responsibility |
| --- | --- |
| `src/main.js` | State, load pipeline, scene assembly, camera lift, UI wiring |
| `src/scene/viewer.js` | Renderer, lights, fog, camera modes, orbit loop |
| `src/scene/fog.js` | Slab fog inside the terrain block |
| `src/ui/panel.js` | Control panel HTML and events |
| `src/ui/picker.js` | OSM 500 m grid cell picker |
| `src/ui/debug.js` | `#debug` log |
| `src/geo/bev.js` | CRS, 500 m grid, ALS COG read, crop |
| `src/geo/stash.js` | IndexedDB view cache |
| `src/geo/forest.js` | BFW/INSPIRE forest mask |
| `src/geo/ortho.js` | basemap.at ortho tiles, warp to LAEA |
| `src/geo/buildings.js` | DLM buildings query |
| `src/geo/water.js` | DLM water query |
| `src/geo/gpkg.js` | HTTP GeoPackage, WKB, RTree |
| `src/geo/gpkgWorker.js` | Worker + empty range check + Range debug posts |
| `src/geo/fetchProgress.js` | TIFF window fetch length check |
| `src/terrain/heightfield.js` | Local grid, sampling, terrain BufferGeometry |
| `src/terrain/waterCarve.js` | 45° / 2 m bowls under water polygons |
| `src/terrain/drape.js` | Ortho DataTexture |
| `src/terrain/material.js` | Slope-based rock shader |
| `src/terrain/rockTexture.js` | Procedural rock albedo |
| `src/terrain/sidewalls.js` | Skirt mesh + soil/rock canvas texture |
| `src/veg/detect.js` | nDOM, local maxima, kind |
| `src/veg/trees.js` | Prototypes, alpine crown, instancing |
| `src/struct/buildings.js` | Extruded walls + optional gable |
| `src/struct/water.js` | Draped water surfaces |
| `src/geom/polygon.js` | Clip, PIP, shore distance, Three shapes |
| `src/style.css` | Layout, panel, picker, debug |

## Tweak index

Use this when changing behaviour. After data-side detection changes, bust the stash. After mesh/material changes, Load is enough.

| Wanted change | Where | Stash? |
| --- | --- | --- |
| Default place / extent / slope | `state` in `src/main.js` | new key if place/extent changes |
| Allowed extents or extent-cell snap | `EXTENTS_M`, `hitCell`, `bevExtent` in `src/geo/bev.js` | keys change if snap changes |
| ALS dataset date | `DATASET` in `src/geo/bev.js` | old rasters stay until key miss or DB delete |
| DLM dataset date / tables / water codes | `src/geo/buildings.js`, `src/geo/water.js` | complete hits keep old vectors |
| Forest source or forestry test | `src/geo/forest.js` | complete hits keep old mask |
| Ortho resolution | `orthoPixelSize` in `loadOrtho` | undersized stash ortho is incomplete and fetched again |
| Min tree height, max tree height 50 m, shrub cutoff, evergreen pointedness, search radius | `src/veg/detect.js` | complete hits keep old detections |
| Stem length, crown shape, prototype height, alpine 60%, 5 m edge inset | `src/veg/trees.js` | Load rebuilds meshes |
| Water bowl depth / lift / colour / cut opacity | `BOWL_DEPTH_M` in `src/terrain/waterCarve.js`, `WATER_LIFT_M`, `WATER_CUT_OPACITY` and material in `src/struct/water.js` | Load rebuilds meshes |
| Gable threshold | `rise > 1` and `eavesGableM > 0` in `src/struct/buildings.js` | Load rebuilds meshes |
| Sidewall layers, stones, tile size, skirt depth | `src/terrain/sidewalls.js` | Load rebuilds meshes |
| Rock-on-steep tile size / default slope | `ROCK_TILE_M`, panel default `slopeDeg` | slope is live; tile size needs reload |
| Fog density / slab height / toggle, far plane, start camera offsets, 2 m clearance, sun time | `src/scene/fog.js`, `src/scene/viewer.js`, `keepStartCameraAboveTerrain` | no stash |
| Stash size / key | `src/geo/stash.js` | — |
| Debug overlay | `#debug` hash, `src/ui/debug.js` | — |

## Failure modes worth remembering

- Load errors are caught in `loadTerrain` and shown in `#status` as `Error: <type> (<human label>)`. The previous mesh stays on screen.
- Camera lift throws if the start camera XZ is not on the terrain mesh.
- Building median height missing throws and aborts the whole load.
- Forest WFS pages at 1000 features. A broken `startIndex` would repeat a full page and the loader would keep requesting.
- GPKG GET must be HTTP 206 with a body equal to the requested Range. A 200 full-file response throws after the synchronous XHR has already received the body.
- Complete stash hits freeze detections. Mesh code changes still show up.
- After the early DTM/DSM stash, a later load failure leaves a partial record. The next Load reuses those heightfields and retries forest onward.
- Changing `DATASET` or DLM URLs does not invalidate existing stash keys. Old records keep serving until the DB is deleted or the key misses.
- Water bowls are a visual 2 m carve. The ALS DTM is the water surface, not a measured bed.
- Water surfaces use polygon-ring vertices only, draped on the uncarved DTM.
- Water cut faces on the tile edge run from that draped surface down to the carved bed.
- Shadow frustum ±220 m does not cover 1500/2000 m tiles.
- A picker click selects the whole extent cell, not a window centred on the click.
- Changing extent snaps to the `sizeM` cell that contains the stored lat/lon. Old 1500/2000 stash keys from the previous 500 m grow layout miss.
- Ortho is 20 cm per pixel up to 8192, so a 2000 m tile is about 0.24 m per pixel.
- Detection radius 4 m merges nearby crowns into one instance.
