# Austria 3D Poly — internal documentation

Vite + Three.js viewer for a square BEV ALS terrain patch in Austria, with orthophoto drape, forest-gated tree instances, DLM buildings, DLM water, and textured sidewalls.

This file is for later fixes and tweaks. Values below are the live constants in source, not a wishlist.

## Run

```text
npm install
npm run dev      # http://localhost:5173/  (strictPort)
npm run build
npm run preview
```

`vite.config.js`: `base: "./"`, port `5173`.

Entry: `index.html` → `src/main.js`.

There are **no URL query parameters**. The only URL flag is the hash `#debug`.

## Coordinate systems

| Space | Use |
| --- | --- |
| WGS84 lon/lat | UI pick, OSM picker |
| EPSG:3035 LAEA | BEV ALS tiles, forest WFS bbox, ortho WMS |
| EPSG:31255 GK Central | DLM GeoPackages (buildings, water) |
| Local scene | metres, origin at heightfield centre |

Local axes (`src/terrain/heightfield.js`, `src/geo/gpkg.js` `ringToLocalGk`):

- `x` = east − `centerEast` (east positive)
- `z` = `centerNorth` − north (south positive)
- `y` = elevation − `hf.zmin` (lowest DTM sample of the loaded mesh is y = 0)

`sampleHeight(hf, x, z)` bilinear-samples the heightfield in local XZ. Out of bounds returns `null`.

Heightfield object:

```text
sizeM, cellM, nx, ny, heights Float32Array,
zmin, zmax, originEast, originNorth, centerEast, centerNorth
```

`nx = ny = sizeM / cellM + 1` before crop. After `cropHeightfield`, `nx`/`ny` can shrink if DTM coverage is incomplete at the border. `extentX = (nx-1)*cellM`, `extentZ = (ny-1)*cellM`.

Grid row `j = 0` is the north edge (`originNorth`). Column `i = 0` is the west edge (`originEast`).

## Scene graph

`createViewer` (`src/scene/viewer.js`) owns `scene` and a `root` group. `main.js` puts these on `root`:

| Object | Name | Built by |
| --- | --- | --- |
| Terrain mesh | (unnamed) | `buildTerrainGeometry` + `createTerrainMaterial` |
| Sidewalls | `sidewalls` | `buildSidewallMesh` |
| Water group | `water` | `buildWater` |
| Scenery group | (unnamed) | trees + buildings |
| Trees | `trees` | `buildTrees` |
| Buildings | `buildings` | `buildBuildings` |

Reload disposes previous terrain, sidewalls, water, and scenery (`disposeObject` in `main.js`). Terrain material disposal also disposes the rock map.

## UI

### Panel (`src/ui/panel.js`, `index.html`)

Toggle `#panel-toggle`: shows/hides `#panel`. Label is `Panel on` / `Panel off`.

| Control | State field | When it takes effect |
| --- | --- | --- |
| Orbit / Isometric / Top | — | Immediate. Calls `viewer.setCameraMode`, then `keepStartCameraAboveTerrain` |
| Pick location | `lat`, `lon` | Updates coords only. Does **not** load |
| Extent 500/1000/1500/2000 | `sizeM` | On **Load terrain** |
| Steepness ° 0–90 | `slopeDeg` | Immediate shader uniform if a mesh is loaded |
| Trees checkbox | `showTrees` | Immediate `trees.visible` |
| Buildings checkbox | `showBuildings` | Immediate `buildings.visible` |
| Load terrain | reads extent from the form | Full load / stash rebuild |

Terrain is always 1 m. There is no resolution control.

Defaults in `main.js`:

```text
lat 47.245083, lon 11.418067
sizeM 500, slopeDeg 50
showTrees true, showBuildings true
```

The app does **not** auto-load on start. Status text lives in `#status` and auto-clears 3.5 s after a successful load.

Load validation:

- `sizeM` in `EXTENTS_M`

### Location picker (`src/ui/picker.js`)

Leaflet OSM map, zoom 14. Click moves the marker. **Use location** writes lat/lon into state and refreshes the panel. **Cancel**, overlay click, or closing discards the pick.

Picking does not snap visually to the 500 m grid. Snapping happens later in `hitCell` / `bevExtent`.

### Camera / mouse (`src/scene/viewer.js`)

OrbitControls: left-drag orbit, right-drag pan, wheel zoom. Damping on. `maxPolarAngle = π * 0.49` (cannot go fully under the mesh).

Camera modes, relative to current `controls.target`:

| Mode | Position |
| --- | --- |
| `orbit` | target + `(110, 85, 140)` |
| `iso` | target + `(160, 150, 160)` |
| `top` | target + `(0, 280, 0.01)` |

After a successful load:

1. Target is set to `(0, centerHeight - zmin, 0)`.
2. Camera mode is forced to `iso`.
3. `keepStartCameraAboveTerrain`: if camera XZ is on the mesh and `camera.y < localTerrainY + 50`, lift Y to that minimum. If the camera XZ is off-mesh, throw.

Same lift runs after Orbit / Iso / Top.

Viewer constants:

| Constant | Value |
| --- | --- |
| FOV | 55° |
| near / far | 0.2 / 4000 |
| fog | `0x8eacc4`, near 1400, far 3200 |
| background | `0x8eacc4` |
| pixel ratio cap | 2 |
| sun shadow map | 2048, ortho ±220 m |
| hemisphere | `0xdde7f2` / `0x3d4630`, 0.85 |
| directional | `0xfff1d0`, 1.15, pos `(80, 140, 40)` |

Shadow camera ±220 m is smaller than a 2000 m tile. Distant trees/buildings can fall outside the shadow frustum.

### Debug

`#debug` shows `#debug-log` and adds `#app.debug` (split layout). `debugLog` records load steps. `debugTimed` logs a start line and a done line with elapsed milliseconds. Status strings are logged with trailing ` NN%` stripped so progress ticks do not flood the log. Hash changes toggle the layout live.

Debug lines include: load key, stash read/write/evict, BEV tile ids and window sizes, hole counts, grid z range, coverage trim, crop size, forest feature/mask counts, ortho size, building/water RTree ids, nDOM stats, detection counts by kind, and mesh build times.

## Load workflow (`loadTerrain` in `src/main.js`)

```text
validate sizeM
viewKey = hitE,hitN,sizeM,1
read IndexedDB stash
  COMPLETE HIT     → rebuild meshes from stashed rasters / detections / vectors
  DTM/DSM HIT      → skip TIFF fetch, continue from forest
  MISS             → load DTM/DSM, crop, stash heightfields, then the rest
applyLoadedView
```

### Stash hit vs miss

A complete stash hit **does not** re-run forest WFS, ortho WMS, DLM queries, nDOM, or detection. Tree kind/height changes in `detect.js` stay invisible until the stash key misses or the record is incomplete.

A DTM/DSM-only hit reuses the cropped 1 m heightfields and continues with forest, ortho, buildings, water, and detection.

To force redetect: change location to another 500 m cell, change extent, or delete the IndexedDB database `austria-3d-poly`.

Stash stores **detections and source data**, not Three.js meshes. Mesh tweaks in `trees.js`, `sidewalls.js`, `water.js`, `buildings.js`, materials, etc. apply on the next Load even on a stash hit, because `applyLoadedView` rebuilds meshes every time.

### Miss path order

1. `loadBevHeightfield` DTM at **1 m**
2. `loadBevSurfacefield` DSM at **1 m**
3. `dtmCoverageBounds(fineDtm)` then crop DTM and DSM
4. **`writeView` of `fineDtm` + `fineDsm` immediately**
5. `loadForestMask(fineDtm)`
6. `loadOrtho(fineDtm)`
7. `loadBuildings(fineDtm)`
8. `loadWaterPolygons(fineDtm)`
9. `buildNdom(fineDtm, fineDsm)` + `detectTrees(fineDtm, ndom, forest.mask)`
10. `writeView` of the complete record
11. `applyLoadedView`

Display terrain, trees, buildings, and water all use the cropped 1 m DTM.

### `applyLoadedView`

Disposes old objects, then:

1. Terrain geometry from `natural` + ortho vertex colours
2. Sidewalls from `natural`
3. Water from `natural` + stashed/fetched polygons
4. Trees from `natural` + detections (tree XZ is local; Y from `sampleHeight(natural, ...)`)
5. Buildings from `natural` + polygons + ortho
6. Apply Trees/Buildings visibility
7. Reset camera as above
8. Status: `Terrain {extentX}×{extentZ} m · {cellM} m · elevation {zmin}–{zmax} m`

If coverage crop shrinks the tile, the status extents are the cropped size, not the requested `sizeM`.

## Grid and BEV ALS (`src/geo/bev.js`)

```text
GRID_M     = 500
EXTENTS_M  = [500, 1000, 1500, 2000]
DATASET    = 20250915
TILE_M     = 50000
```

Tile URL:

```text
https://data.bev.gv.at/download/ALS/{DTM|DSM}/20250915/ALS_{kind}_CRS3035RES50000mN{n}E{e}.tif
```

`n`/`e` are the south-west origin of the 50 km tile, floored to 50 000 m.

### Hit cell and extent

`hitCell(lat, lon)`: project to EPSG:3035, floor east/north to 500 m.

`bevExtent(lat, lon, sizeM)`:

```text
cells  = sizeM / 500
before = floor((cells - 1) / 2)
minX   = hitE - before * 500
minY   = hitN - before * 500
maxX   = minX + sizeM
maxY   = minY + sizeM
```

| sizeM | cells | before | growth |
| --- | --- | --- | --- |
| 500 | 1 | 0 | the hit cell itself |
| 1000 | 2 | 0 | hit cell plus one cell east and north |
| 1500 | 3 | 1 | one cell around the hit cell |
| 2000 | 4 | 1 | hit cell, one cell west/south, two cells east/north |

Two picks inside the same 500 m cell produce the same 500 m view and the same stash key. Larger extents are keyed by the **hit cell**, not by the grown origin.

### Raster read

- Request window padded by 4 m
- geotiff `fromUrl`, cached in `tiffCache` for the page lifetime
- Read a pixel window with 1 px extra, bilinear sample
- NoData: non-finite, GDAL NoData, or outside `[-1000, 5000]` → `NaN`
- `fillHoles`: 8 passes, 4-neighbour mean, a hole fills only if ≥ 2 finite neighbours
- TIFF fetch progress: `withFetchProgress` requires `Content-Length` and an exact body length

### Coverage crop

`dtmCoverageBounds` trims fully incomplete border rows/cols. Any remaining interior gap throws: `Gaps in the BEV DTM grid, choose another extent.`

`cropHeightfield` refuses leftover NaNs.

## Forest mask (`src/geo/forest.js`)

WFS:

```text
https://haleconnect.com/ows/services/org.1037.63590ee1-ed40-4c0d-b3ab-50e60af80522_wfs
typeNames=elu:ExistingLandUseObject
bbox=minX,minY,maxX,maxY,EPSG:3035
srsName=EPSG:4326
outputFormat=application/geo+json
count=1000
```

A feature is forest if `hilucsPresence.HILUCSPresence.orderedList.href` or `specificLandUse.href` contains `forestry` (case-insensitive).

Polygons are projected to EPSG:3035. Each 1 m DTM cell centre is point-in-polygon tested (outer ring minus holes). Mask is `Uint8Array` 0/1.

`count=1000` is a hard cap. A dense 2000 m tile that returns more land-use features than that will silently miss some polygons.

## Orthophoto (`src/geo/ortho.js`)

WMS GetMap:

```text
https://kataster.bev.gv.at/ortho/ows
LAYERS=bev:RGB
CRS=EPSG:3035
WIDTH=HEIGHT=1024
FORMAT=image/jpeg
```

WMS 1.3.0 + EPSG:3035 bbox order is `minNorth,minEast,maxNorth,maxEast`.

The JPEG is always 1024×1024 for the whole tile, independent of `sizeM`. `ortho.sample(x, z)` bilinear-reads that image in local XZ.

## DLM GeoPackages (`src/geo/gpkg.js`, `gpkgWorker.js`)

Opened once per page via `sql.js-httpvfs`, `serverMode: "full"`, `requestChunkSize: 4096`. Range GETs go through a wrapped worker that counts bytes for progress.

Progress percent is a heuristic: `100 * delta / (delta + 131072)`, clamped 1–99, then 100% when the query finishes. It is not a true file-size percent.

Geometry: GeoPackage binary header `GP`, WKB Polygon (3) or MultiPolygon (6). Empty flag returns `[]`. Other types throw.

RTree: walk from node 1, depth from the root header, 24-byte cells, keep overlapping ids.

Local conversion: GK Central → LAEA → local XZ using `hf.centerEast` / `hf.centerNorth`. Query bounds: the four LAEA corners of the heightfield, converted to GK, then min/max.

### Buildings (`src/geo/buildings.js`)

```text
https://data.bev.gv.at/download/DLM/DLM_20260323/DLM_8000_BAUWERK_20260323.gpkg
table  BWK_8100_BAUWERK_F
rtree  rtree_BWK_8100_BAUWERK_F_geom_node
fields id, geom, HOEHE_OBJEKT_MEDIAN, HOEHE_OBJEKT_MAX
```

- `heightM` = median. Missing or ≤ 0 throws.
- `maxM` = max if finite, > 0, and ≥ median; otherwise `maxM = heightM`.

### Water (`src/geo/water.js`)

```text
https://data.bev.gv.at/download/DLM/DLM_20260323/DLM_5000_BODENBEDECKUNG_20260323.gpkg
table  BOD_5300_WASSER_F
rtree  rtree_BOD_5300_WASSER_F_geom_node
F_CODE in {5301, 5302, 5311}
```

Other water codes in that table are skipped.

## Tree detection (`src/veg/detect.js`)

Requires `hf.cellM === 1`.

1. `nDOM = max(0, DSM − DTM)`
2. 3×3 mean smooth (edge cells use the available neighbours)
3. Candidate cell if forest mask is 1, smoothed height ≥ **2.5 m**, and the cell is a local max in radius **4** (ties broken toward smaller `j`, then smaller `i`)
4. Skip a 4-cell border
5. Kind:
   - height ≤ **4 m** → `shrub`
   - else if `height − ringMean > 1.2` → `evergreen`
   - else → `deciduous`
6. `ringMean` is the 5×5 neighbourhood excluding the centre
7. Yaw: `((i * 12.9898 + j * 78.233) % 1) * 2π`

Detection record:

```text
{ x, z, heightM, kind, yaw }
```

`x`/`z` are local coordinates of the 1 m cell.

## Tree meshes (`src/veg/trees.js`)

Prototype heights used as the scale denominator:

| Kind | Constant | Prototype height |
| --- | --- | --- |
| evergreen | `EVERGREEN_H` | 5.1 |
| deciduous | `DECIDUOUS_H` | 3.85 |
| shrub | `SHRUB_H` | 1.95 |

Instance scale = `heightM / protoH`. World height of a tree is therefore the detected nDOM height, as long as the prototype’s visual top matches that constant.

Alpine rule: if `hf.zmin > 1700` (`ALPINE_MIN_M`), crown parts scale XZ by `0.6` (`ALPINE_CROWN`). Trunks keep full `item.scale`. The whole tile uses one `zmin`; there is no per-tree elevation test.

`bakeParts` marks a part as crown when geometry type is **not** `CylinderGeometry`.

### Evergreen prototype

- Trunk: cylinder r 0.12–0.18, height 1.6, y = 0.8, colour `0x5a4636`
- Four cones, 6 sides: radius `1.35 - i*0.22`, height 1.7, y = `1.7 + i*0.85`, colour `0x3f5a3c`

### Deciduous prototype

- Trunk: cylinder r 0.14–0.20, height **1.7**, y = **0.85**, colour `0x5c4a3a`
- Four icosahedron blobs, `scale.y = 0.85`, colour `0x6a7a45`

```text
[x, y, z, r]
[ 0.0, 2.6,  0.0, 1.50]
[ 0.7, 2.3,  0.2, 1.10]
[-0.6, 2.4, -0.3, 1.15]
[ 0.1, 3.0, -0.5, 1.00]
```

Lowest blob bottom is about `2.3 - 1.1*0.85 = 1.365`, so the crown overlaps the 1.7 m trunk.

### Shrub prototype

Same deciduous blob layout, shifted +0.5 in Y in the source table, then:

- radius and XZ offsets × `SHRUB_DIAM` (0.7)
- no trunk
- group shifted so the lowest blob bottom sits on y = 0

One `InstancedMesh` per prototype part. Empty kinds are skipped. Group name `trees`.

If you change prototype geometry, update the matching `*_H` so detected height still maps to world height. If you add a non-cylinder trunk, update `bakeParts` crown detection.

## Terrain mesh and drape

`buildTerrainGeometry`: regular grid, two triangles per cell, vertex Y = `height - zmin`, vertex colours from `orthoColors`.

`orthoColors` (`src/terrain/drape.js`):

```text
shade = 0.55 + 0.45 * hillshade
rgb   = ortho * shade
```

Hillshade light direction `(0.45, 0.75, 0.35)`, minimum N·L `0.18`.

### Rock-on-steep shader (`src/terrain/material.js`, `rockTexture.js`)

`MeshStandardMaterial` with vertex colours. If surface slope ≥ `slopeDeg`, replace albedo with triplanar rock.

- `ROCK_TILE_M = 12`
- rock texture 512², wrapping repeat
- blend weights `abs(normal)^4`, normalised
- `setTerrainSlope` writes `uSlopeMinRad` live; no reload

## Sidewalls (`src/terrain/sidewalls.js`)

Four edge strips, north → east → south → west. Each edge sample emits four vertices: top, soil bottom, soil bottom again, base. Soil band uses the painted texture; the lower band uses a rock UV slice.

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

Underground thickness is multiplied by `1 + 0.2 * undulation` (±20%). Layer edges use the same wide undulation, not a per-pixel sawtooth.

Stony layers: warped Voronoi stones, cell size 32 or 64 depending on a layer hash, lighter/darker tones, dark cracks. Island mask from multi-scale noise; islands drop the stone pattern and keep a weak tone variation.

Texture V: top of mesh = 1, 220 m down = 0. Below that, UVs jump to the rock slice. Horizontal U repeats every 160 m along the edge.

The soil texture is generated on a canvas at mesh-build time. Changing layer constants needs a reload, not a shader tweak.

## Water (`src/struct/water.js`)

For each polygon:

1. Reject rings with fewer than 4 points
2. Clip to the terrain AABB (`clipPolygonToTerrain`)
3. Plane height = median DTM of grid cells whose centres lie inside the clipped polygon; if none, sample the outer-ring centroid
4. `ShapeGeometry`, rotate into XZ
5. `mesh.position.y = height - hf.zmin + 0.05`

The +0.05 m lift plus `polygonOffset` (−1, −1) is there to stop coplanar z-fighting with the terrain. DTM bumps above the median can still poke through the plane.

Material: colour `0x2f6f9a`, roughness 0.18, metalness 0.08, opacity 0.82.

## Buildings (`src/struct/buildings.js`)

Each clipped footprint:

- Ground Y = minimum sampled terrain height on the footprint vertices, minus `zmin`
- Colour = ortho sample at the outer-ring centroid
- `rise = maxM - heightM`
- `eavesGableM = 2 * heightM - maxM`
- Gable roof if `rise > 1` **and** `eavesGableM > 0`
- Walls extruded to eaves height (`eavesGableM` if gable, else `heightM`)
- Gable roof: minimum-area oriented bounding box, ridge along the long axis through the OBB centre, split the ring at the two ridge hits, triangulate each side with height falling from `maxM` at the ridge to eaves at the wall

Holes in footprints are kept on the wall extrusion via `shapeFromPolygon`. The gable roof uses the outer ring only.

## Polygon helpers (`src/geom/polygon.js`)

- Sutherland–Hodgman clip of every ring to `[-halfX, halfX] × [-halfZ, halfZ]`
- Outer clip with fewer than 4 closed points → polygon dropped
- `shapeFromPolygon` forces outer CCW and holes CW in the Three.js XY shape, using `(x, -z)` so after the water/building X rotation the footprint lands on XZ

## Stash (`src/geo/stash.js`)

```text
IndexedDB  austria-3d-poly
store      views
keyPath    key
MAX_BYTES  150 MiB
```

Key:

```text
`${hitE},${hitN},${sizeM},1`
```

Example for the default site, 500 m: `4428000,2682000,500,1`.

After crop, the record may contain only `fineDtm` and `fineDsm`. A complete record also has `forestMask`, `orthoImage`, `buildings`, `waters`, `treeDetections`. `natural` is stored as `null`.

Eviction: oldest `savedAt` first, until `total + incoming ≤ 150 MiB`. Typed arrays are revived on read.

Byte estimate uses raw typed-array lengths plus `JSON.stringify` of buildings, waters, and detections.

## Progress and fetch wrappers

| Helper | File | Role |
| --- | --- | --- |
| `withFetchProgress` | `src/geo/fetchProgress.js` | Temporarily replaces `window.fetch` during one TIFF window read |
| `withGpkgProgress` | `src/geo/gpkg.js` | Reports GPKG range-byte growth |
| `setStatus` | `src/main.js` | Panel status + debug log |

`withFetchProgress` is not re-entrant. Overlapping TIFF reads would clobber `window.fetch`. The current loader awaits DTM then DSM, so they do not overlap.

## File map

| Path | Responsibility |
| --- | --- |
| `src/main.js` | State, load pipeline, scene assembly, camera lift, UI wiring |
| `src/scene/viewer.js` | Renderer, lights, fog, camera modes, orbit loop |
| `src/ui/panel.js` | Control panel HTML and events |
| `src/ui/picker.js` | OSM location modal |
| `src/ui/debug.js` | `#debug` log |
| `src/geo/bev.js` | CRS, 500 m grid, ALS COG read, crop |
| `src/geo/stash.js` | IndexedDB view cache |
| `src/geo/forest.js` | BFW/INSPIRE forest mask |
| `src/geo/ortho.js` | BEV ortho WMS |
| `src/geo/buildings.js` | DLM buildings query |
| `src/geo/water.js` | DLM water query |
| `src/geo/gpkg.js` | HTTP GeoPackage, WKB, RTree |
| `src/geo/gpkgWorker.js` | Worker + range progress |
| `src/geo/fetchProgress.js` | TIFF download progress |
| `src/terrain/heightfield.js` | Local grid, sampling, terrain BufferGeometry |
| `src/terrain/drape.js` | Ortho × hillshade vertex colours |
| `src/terrain/material.js` | Slope-based rock shader |
| `src/terrain/rockTexture.js` | Procedural rock albedo |
| `src/terrain/sidewalls.js` | Skirt mesh + soil/rock canvas texture |
| `src/veg/detect.js` | nDOM, local maxima, kind |
| `src/veg/trees.js` | Prototypes, alpine crown, instancing |
| `src/struct/buildings.js` | Extruded walls + optional gable |
| `src/struct/water.js` | Flat water planes |
| `src/geom/polygon.js` | Clip, PIP, Three shapes |
| `src/style.css` | Layout, panel, picker, debug |

## Tweak index

Use this when changing behaviour. After data-side detection changes, bust the stash. After mesh/material changes, Load is enough.

| Wanted change | Where |
| --- | --- |
| Default place / extent / slope | `state` in `src/main.js` |
| Allowed extents or 500 m snap | `GRID_M`, `EXTENTS_M`, `bevExtent` in `src/geo/bev.js` |
| ALS dataset date | `DATASET` in `src/geo/bev.js` |
| DLM dataset date / tables / water codes | `src/geo/buildings.js`, `src/geo/water.js` |
| Forest source or forestry test | `src/geo/forest.js` |
| Ortho resolution | `size` in `loadOrtho` |
| Min tree height, shrub cutoff, evergreen pointedness, search radius | `src/veg/detect.js` |
| Stem length, crown shape, prototype height, alpine 60% | `src/veg/trees.js` |
| Water lift / colour | `src/struct/water.js` |
| Gable threshold | `rise > 1` and `eavesGableM > 0` in `src/struct/buildings.js` |
| Sidewall layers, stones, tile size, skirt depth | `src/terrain/sidewalls.js` |
| Rock-on-steep tile size / default slope | `ROCK_TILE_M`, panel default `slopeDeg` |
| Fog, far plane, start camera offsets, 50 m clearance | `src/scene/viewer.js`, `keepStartCameraAboveTerrain` |
| Stash size / key | `src/geo/stash.js` |
| Debug overlay | `#debug` hash, `src/ui/debug.js` |

## Failure modes worth remembering

- Load errors are caught in `loadTerrain` and shown in `#status` as `err.stack`. The previous mesh stays on screen.
- Camera lift throws if the start camera XZ is not on the terrain mesh.
- Building median height missing throws and aborts the whole load.
- Forest WFS `count=1000` can under-mask large extents.
- Complete stash hits freeze detections. Mesh code changes still show up.
- After the early DTM/DSM stash, a later load failure leaves a partial record. The next Load reuses those heightfields and retries forest onward.
- Water is a single median plane per polygon.
- Shadow frustum ±220 m does not cover 1500/2000 m tiles.
