# Basemap

The Dispatch Dashboard map draws a vector basemap of Trinidad from one PMTiles file, `public/tiles/trinidad.pmtiles`. The file is a Protomaps basemap build (schema v4) with the layers `boundaries`, `buildings`, `earth`, `landcover`, `landuse`, `places`, `pois`, `roads` and `water`, for zoom 0 to 15.

The file is not committed to git (`public/tiles/` and `*.pmtiles` are in `.gitignore`). Rebuild it with the steps below.

## Runtime behaviour

The app never fetches the basemap from the internet. The server `server.ts` serves the file at `/tiles/trinidad.pmtiles` with `Accept-Ranges: bytes` and `206 Partial Content` (`src/server/static-tiles.ts`). The style (`/map/style-dark.json`, `/map/style-light.json`) and the glyphs (`/map/glyphs/...`) are same-origin files too. The map controller replaces any other host with an inert `data:` URL (`transformRequest` in `src/ui/map/map-controller.ts`), and the e2e specs block every request that leaves the origin.

With the internet down and the LAN up, the map renders from the same file.

## Rebuild the tileset

You need internet once, on a machine that has the `pmtiles` command line tool (https://github.com/protomaps/go-pmtiles/releases).

```powershell
New-Item -ItemType Directory -Force public\tiles | Out-Null
pmtiles extract https://build.protomaps.com/20261124.pmtiles public\tiles\trinidad.pmtiles --bbox=-61.95,10.03,-60.89,10.85 --maxzoom=15
```

- `20261124` is the date of the build used for the current file. Protomaps keeps daily builds for one week only (plus the latest build of each version), so that date now returns 404. Replace it with a current date from https://maps.protomaps.com/builds. Check the layers afterwards with `pmtiles show public\tiles\trinidad.pmtiles`.
- `--bbox` is `west,south,east,north` and covers Trinidad and Tobago.
- `--maxzoom=15` matches `MAP_MAX_ZOOM` in `src/design/map-style.ts`. Do not raise it without raising that constant.

The extract reads only the byte ranges it needs, not the whole planet file. The current Trinidad file is about 15 MB.

`scripts/fetch-tiles.ts` builds an OpenMapTiles-schema file with Planetiler. The style no longer reads that schema, so do not use it to make the tileset. Use the extract above.

### If the schema changes

`src/design/map-style.ts` reads these Protomaps fields: `roads.kind` (`highway`, `major_road`, `minor_road`, `path`), `roads.name` and `roads.ref`, `places.kind` and `places.kind_detail`, `places.population_rank`, `water.kind`, `water.name`, `landuse.kind`, `landcover.kind`, and `boundaries.kind_detail` (admin level). After you change a tileset or the style, inspect a tile before you trust the names, then run `npm run map:style` and commit the two generated style files.

## Location

By default the server reads `public/tiles/trinidad.pmtiles`. Set `TILES_PATH` to serve a file from another location, for example on a data disk:

```powershell
$env:TILES_PATH = "D:\data\trinidad.pmtiles"; npm start
```

## Licence and attribution

The data comes from OpenStreetMap and is available under the Open Database Licence (ODbL), which requires attribution. The basemap is built and published by Protomaps, which asks to be credited as well.

The map shows the text `© OpenStreetMap contributors · Protomaps` in its bottom right corner, in both Dashboard themes. The text is `mapAttribution` in `src/copy/terms.ts`. It is also written into the `attribution` field of the style source. Do not remove it, and change it only in `src/copy/terms.ts`.

Links for the licence terms: https://www.openstreetmap.org/copyright and https://docs.protomaps.com/basemaps/downloads.

## Fonts

Labels use IBM Plex Sans Medium and IBM Plex Mono Bold. The glyph ranges in `public/map/glyphs/` are generated from `assets/fonts/` by `npm run map:style`. Nothing is loaded from a font host.

## Satellite imagery

The Satellite and Hybrid map types draw a second PMTiles file, `public/tiles/trinidad-imagery.pmtiles`: 256-pixel JPEG tiles of a Sentinel-2 composite for the box west -61.95, south 10.03, east -60.89, north 10.85, zoom 0 to 14. Beyond zoom 14 the map scales the zoom 14 tiles up to its maximum zoom of 15. The file is not committed to git (`public/tiles/` and `*.pmtiles` are in `.gitignore`).

The server and the apps never fetch imagery. `server.ts` serves the file at `/tiles/trinidad-imagery.pmtiles` with `Accept-Ranges: bytes`, `206 Partial Content`, `416` for a bad range and a `404` that names `npm run map:imagery` when the file is missing. Set `IMAGERY_TILES_PATH` to serve it from another location, the way `TILES_PATH` does for the vector basemap. Without the file, Satellite and Hybrid show as not installed.

The file is made by the Imagery Pipeline, which runs on a PC with internet access, outside the server, the apps and CI, about once a year. It downloads several GB of Sentinel-2 data. Copy the finished file to the server.

### Licence and attribution

- **Data.** Copernicus Sentinel data is available on a free, full and open basis. The legal notice of the European Commission allows reproduction, distribution, communication to the public, and adaptation, modification and combination with other data, so commercial use is allowed. It gives no warranty.
- **Notice that the terms require.** Where the data is adapted or modified, the user shows `Contains modified Copernicus Sentinel data [Year]`. The composite is a modified product, so GhostLink uses this form. The year is the sensing year, or `2024-2025` when the Imagery Period spans two years. The pipeline writes the text into the tileset metadata (`attribution`), `GET /api/map/types` returns it, and the map controller applies it to the raster source and shows it in the map corner (Map Type Satellite and Hybrid; Hybrid shows it together with the OpenStreetMap and Protomaps text).
- **Terms.** Legal notice on the use of Copernicus Sentinel Data and Service Information: https://sentinels.copernicus.eu/documents/247904/690755/Sentinel_Data_Legal_Notice (the Copernicus Data Space terms refer to this address). A copy of the text: https://ads.atmosphere.copernicus.eu/licences/ec-sentinel. **Checked on 2026-11-27.** The sentinels.copernicus.eu document is a PDF that could not be opened by the tool that was used for the check, so the wording above was read from the copy at ads.atmosphere.copernicus.eu. Re-read the original when the notice text changes.
- **STAC provider.** The default source is the Earth Search STAC API of Element 84, `https://earth-search.aws.element84.com/v1`. It is a free API that needs no account. It indexes the Sentinel-2 Cloud-Optimized GeoTIFF copy on the AWS Registry of Open Data (https://registry.opendata.aws/sentinel-2-l2a-cogs), which lists its licence as free, full and open Sentinel data access. The registry page of 2026-11-27 also notes that the backfill of historical data is paused at the request of the original data provider. Recent scenes are still added. The Earth Search README (https://github.com/Element84/earth-search) answered with HTTP 503 on the day of the check, so the provider's own terms text was not re-read. Check it before the first build.
- **Other sources.** The pipeline accepts the collections `sentinel-2-l2a` and `sentinel-2-c1-l2a`. Any other collection is refused unless the command line has `--licence-confirmed "<licence name>"`, and the name goes into the tileset metadata. The Copernicus Data Space Ecosystem STAC API can be selected with `--stac-url`, but it needs an account to download the data.

### Prerequisites

Pick one way to run. Docker needs nothing else. Native needs all of the following on the PC:

| Tool | Needed for |
|---|---|
| Node.js 22.13 or later (24 is used here), where `node:sqlite` needs no flag | `npm run map:imagery`, the `node:sqlite` metadata step |
| Python 3.12 or later with the packages of `scripts/imagery/requirements.txt` | the composite step |
| GDAL 3.x command line tools `gdalwarp`, `gdal_translate`, `gdaladdo` | warp, MBTiles, overviews |
| `pmtiles` (go-pmtiles) | MBTiles to PMTiles |
| Docker, if you use `--docker` | runs all of the above in an image built from `scripts/imagery/Dockerfile` |

Free disk: keep 15 GB free. Internet: the first build reads about 3 to 6 GB of scene windows over HTTPS.

### Command lines

Docker (the image `ghostlink-imagery` is built on the first run, and the repository is mounted into it, so every path must be inside the repository):

```powershell
npm run map:imagery -- --docker --start 2025-01-01 --end 2025-12-31
```

Native, in a virtual environment:

```powershell
python -m venv .cache\imagery-venv
.cache\imagery-venv\Scripts\Activate.ps1
python -m pip install -r scripts\imagery\requirements.txt
npm run map:imagery -- --start 2025-01-01 --end 2025-12-31
```

Without `--docker` or `--native` the script uses the tools of the PC when all are present and Docker otherwise. It checks the prerequisites first and names each missing one.

| Option | Default | Meaning |
|---|---|---|
| `--start`, `--end` | required | Imagery Period, `YYYY-MM-DD`. |
| `--max-cloud` | 40 | Scene cloud cover limit in percent (`eo:cloud_cover`). |
| `--min-scenes` | 5 | Stop with the count when fewer scenes remain, also after skipped scenes. |
| `--max-gap-percent` | 1 | Stop when the Residual Gap is above this percentage. |
| `--stac-url` | Earth Search v1 | Another STAC API. |
| `--scenes <file>` | none | Build from a `scenes.json` with no search. |
| `--collection` | `sentinel-2-l2a` | Also allowed: `sentinel-2-c1-l2a`. |
| `--licence-confirmed <name>` | none | Allows another collection and records the licence name. |
| `--cache <dir>` | `.cache/imagery/windows` | Downloaded windows. A repeated run with the same scene list reuses them. |
| `--out <file>` | `public/tiles/trinidad-imagery.pmtiles` or `IMAGERY_TILES_PATH` | Target file. |
| `--work-dir <dir>` | `.cache/imagery/build` | `scenes.json`, `composite.tif`, `composite-report.json`, `warped-3857.tif`, the MBTiles file. |
| `--docker`, `--native` | automatic | Where the commands run. |
| `--python <command>` | `python` | Python of the native mode. |

The script prints the size and the run time, and exits with a non-zero status when something stops it. The target file is replaced only when everything succeeded. The conversion goes to `trinidad-imagery.tmp.pmtiles` next to the target, and the script renames it after the size check (at most 150 MB) and the metadata check pass. If the server holds the old file open and the rename fails, the message says so.

### How the composite is made

1. **Search.** The STAC API returns the Sentinel-2 L2A scenes that intersect the box in the Imagery Period with cloud cover up to `--max-cloud`. Their identifiers, hrefs, scale and offset go to `scenes.json`.
2. **Read.** For each scene the script reads only the box window of B04, B03, B02 (10 m) and the Scene Classification Layer (20 m, nearest neighbour to 10 m) from the cloud-optimised GeoTIFFs. All scenes share EPSG:32620, so no value is resampled before the median. Reflectance is `DN * scale + offset` with the values of the STAC item, which keeps scenes from before and after the 2022 processing baseline comparable. A read that fails is retried 3 times, then the scene is skipped and listed in `composite-report.json`. A scene in another projection, or one without scale and offset, is skipped at once.
3. **Tiers.** Each observation gets a class from the SCL value: Clear (4, 5, 6), Marginal (2, 7, 10), Cloudy (3, 8, 9), Invalid (0, 1). Cloudy and thin cirrus areas are widened by 2 pixels first. A Clear pixel inside that border becomes Marginal, so a cloud edge enters the composite only when no Clear observation exists.
4. **Median.** Per pixel and band, in strips of 256 rows (peak memory stays well below 4 GB): the median of the Clear observations; with none, of the Marginal ones; with none, of the Cloudy ones of the lowest rank in the order 3, 8, 9. With no valid observation at all the pixel is a Residual Gap.
5. **Gaps.** The report counts the share of pixels by the tier that supplied them (Clear, Marginal, Cloudy, Residual Gap) and the build stops above `--max-gap-percent`. Gaps are then filled from neighbours within 5 pixels (GDAL's fill-nodata routine, called through rasterio) and what remains takes neutral grey (128, 128, 128). The report holds both shares.
6. **Stretch.** `round(255 * clamp(r / 0.30, 0, 1) ** (1 / 2.2))`, the same constants in every build. They are written to the metadata.
7. **Tile.** `gdalwarp -t_srs EPSG:3857 -r bilinear` at 9.5546 m per pixel (zoom 14) on the tile grid, `gdal_translate -of MBTILES` with JPEG quality 85, then `gdaladdo -r average` for zoom 13 down to 0. The script stops if the MBTiles maximum zoom is not 14 or the minimum zoom is not 0.
8. **Metadata and convert.** The metadata rows (see below) are written into the MBTiles file with `node:sqlite`, then `pmtiles convert` writes the archive.

The `luminance_p02` and `luminance_p98` values are the 2nd and 98th percentile of the relative luminance of the composite averaged over blocks of 16 by 16 pixels (about 160 m, close to a zoom 10 pixel). The script prints a warning when a value is outside `IMAGERY_LUMINANCE` (0.01 to 0.65) in `src/design/tokens.ts`. The `bytes` row is the size of the MBTiles file when the rows are written. The server reports the real file size from the file system.

Metadata keys: `name`, `format`, `bounds`, `minzoom`, `maxzoom`, `attribution`, `licence`, `source`, `collection`, `period`, `sensing_years`, `scene_count`, `build_date`, `bytes`, `stretch`, `tool_versions`, `luminance_p02`, `luminance_p98`. `pmtiles convert` moves `format`, `bounds`, `minzoom` and `maxzoom` into the file header.

### Pinned versions

Looked up on 2026-11-27. The same numbers are in `scripts/imagery/requirements.txt`, `scripts/imagery/requirements-dev.txt` and `scripts/imagery/Dockerfile`. Change all of them together.

| Tool | Version | Where it comes from |
|---|---|---|
| pystac-client | 0.9.1 | PyPI |
| rasterio | 1.5.2 (bundles GDAL 3.12.2) | PyPI |
| numpy | 2.5.5 | PyPI |
| pytest (tests only) | 9.2.0 | PyPI |
| hypothesis (tests only) | 6.170.17 | PyPI |
| GDAL command line tools in Docker | 3.13.3, image `ghcr.io/osgeo/gdal:ubuntu-small-3.13.3` | official OSGeo image on ghcr.io |
| go-pmtiles | 1.31.2 | GitHub release v1.31.2, SHA-256 checked in the Dockerfile |

The Python packages need Python 3.12 or later. A native build uses the GDAL tools and the `pmtiles` of the PC, so pick versions close to the ones above, or use `--docker`.

### Expected run time, disk and output

These are estimates from the data sizes, not measurements. The maintainer fills the last column after the first build.

| Item | Estimate | Measured |
|---|---|---|
| Window size | about 10,600 by 9,100 pixels at 10 m (96 million pixels) | |
| Scenes | 10 to 25 for 12 months at the 40 percent cloud limit | |
| Download | about 3 to 6 GB; 10 to 20 minutes at 50 Mbit/s | |
| Compute | 15 to 40 minutes for the median, 5 to 10 minutes for warp and tiling | |
| Total run time | about 30 to 90 minutes | |
| Disk | `.cache/imagery/` 3 to 8 GB, composite and warped files about 0.6 GB, the MBTiles file about the final size; keep 15 GB free | |
| Output | about 1,900 tiles at zoom 14, about 2,500 in all; 45 to 70 MB, inside the 40 to 100 MB range of the requirement; the build fails above 150 MB | |

### Yearly rebuild

1. Pick the new Imagery Period, for example the last 12 months. A period that ends before the rainy season gives fewer cloud gaps. Check the counts in the report.
2. Run the command with the new `--start` and `--end`. The first run writes `scenes.json` into the work folder (`.cache/imagery/build/`). Keep a copy of that file with the date, because it makes the build repeatable.
3. Read the output. The share by class and the Residual Gap are printed and stored in `composite-report.json`. Raise `--max-cloud`, lengthen the period or raise `--max-gap-percent` only if the gaps are acceptable.
4. To repeat a build exactly, or to retry after a failure at the tiling step, run `npm run map:imagery -- --scenes <copy of scenes.json>`. No search happens, and the windows come from the cache.
5. Copy `public/tiles/trinidad-imagery.pmtiles` to the server (or to the `IMAGERY_TILES_PATH` location). Check `GET /api/map/types`: `satellite.available` is true and the attribution names the year of the imagery.
6. Delete `.cache/imagery/windows/` to free the disk once the file is accepted.
7. Fill the "Measured" column above after the first build, and update the pinned versions when you change them.

### Tests of the pipeline

The Python tests run separately from `npm test`:

```powershell
python -m venv .cache\imagery-venv
.cache\imagery-venv\Scripts\Activate.ps1
python -m pip install -r scripts\imagery\requirements.txt -r scripts\imagery\requirements-dev.txt
npm run map:imagery:test
```

They use pytest and Hypothesis (Properties 25 and 26) and tiny synthetic rasters. They need no network. The wrapper's own checks are in `tests/scripts/build-imagery.test.ts` and run with `npm test`.
