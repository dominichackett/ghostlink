# Basemap

The Dispatch Dashboard map draws a vector basemap of Trinidad from one PMTiles file, `public/tiles/trinidad.pmtiles`. The file is a Protomaps basemap build (schema v4) with the layers `boundaries`, `buildings`, `earth`, `landcover`, `landuse`, `places`, `pois`, `roads` and `water`, for zoom 0 to 15.

The file is not committed to git (`public/tiles/` and `*.pmtiles` are in `.gitignore`). Rebuild it with the steps below.

## Runtime behaviour

The app never fetches the basemap from the internet. The server `server.ts` serves the file at `/tiles/trinidad.pmtiles` with `Accept-Ranges: bytes` and `206 Partial Content` (`src/server/static-tiles.ts`). The style (`/map/style-dark.json`, `/map/style-light.json`) and the glyphs (`/map/glyphs/...`) are same-origin files too. The map controller replaces any other host with an inert `data:` URL (`transformRequest` in `src/ui/map/map-controller.ts`), and the e2e specs block every request that leaves the origin.

With the internet down and the LAN up, the map renders from the same file.

## Rebuild the tileset

You need internet once, on a machine that has the `pmtiles` command line tool (https://github.com/protomaps/go-pmtiles/releases).

```powershell
pmtiles extract https://build.protomaps.com/20261124.pmtiles public\tiles\trinidad.pmtiles --bbox=-61.95,10.03,-60.89,10.85 --maxzoom=15
```

- `20261124` is the date of the Protomaps daily build. Pick a newer build to refresh the data. Check the layers afterwards with `pmtiles show public\tiles\trinidad.pmtiles`.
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
