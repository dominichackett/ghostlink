"""Build the Imagery Composite from Sentinel-2 L2A scenes (ghostlink-admin-maps Req 15.2, 16.6, 26.2-26.13, 26.18-26.20).

Part of the Imagery Pipeline. It runs on a PC with internet access, outside the GhostLink server, the apps and CI.
`npm run map:imagery` (scripts/build-imagery.ts) calls it first and then tiles the result with GDAL.

Steps:
  1. STAC search (or `--scenes scenes.json`, which skips the search), collection allowlist, scenes.json.
  2. Windowed reads of red (B04), green (B03), blue (B02) and scl for the bounding box, 3 attempts per window,
     cached as DEFLATE GeoTIFFs under --cache, so a repeated run with the same scene list downloads nothing.
  3. Per strip of 256 rows: reflectance, class (composite.classify), tiered median (composite.select_composite).
  4. Residual gaps: filled from neighbours within 5 pixels (GDALFillNodata, the algorithm behind
     `gdal_fillnodata -md 5`, called through rasterio.fill), the rest takes neutral grey.
  5. Fixed colour stretch (composite.stretch), composite.tif (8-bit RGB, EPSG:32620, 10 m) and composite-report.json.

Pinned tool versions: see requirements.txt and Dockerfile in this folder.
"""

from __future__ import annotations

import argparse
import contextlib
import datetime as dt
import json
import os
import platform
import sys
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

import numpy as np

from composite import (
    NEUTRAL_GREY,
    STRETCH_CONSTANTS,
    TIER_CLEAR,
    TIER_CLOUDY,
    TIER_GAP,
    TIER_MARGINAL,
    classify,
    select_composite,
    stretch,
    DILATE_PIXELS,
)

# Req 15.1: west, south, east, north in degrees.
BBOX = (-61.95, 10.03, -60.89, 10.85)
DEFAULT_STAC_URL = "https://earth-search.aws.element84.com/v1"
DEFAULT_COLLECTION = "sentinel-2-l2a"
# Req 16.6: only these collections without --licence-confirmed.
ALLOWED_COLLECTIONS = ("sentinel-2-l2a", "sentinel-2-c1-l2a")
DEFAULT_LICENCE = "Copernicus Sentinel data, free, full and open"

TARGET_CRS = "EPSG:32620"
PIXEL_SIZE = 10.0
STRIP_ROWS = 256
READ_ATTEMPTS = 3  # Req 26.20
MAX_FILL_DISTANCE = 5  # Req 26.11, pixels
BAND_ASSETS = ("red", "green", "blue")
SCL_ASSET = "scl"
LUMINANCE_BLOCK = 16  # about 160 m, close to the 153 m of a zoom 10 pixel

DEFAULT_CACHE = ".cache/imagery/windows"
DEFAULT_OUT_DIR = ".cache/imagery/build"


class PipelineError(Exception):
    """A condition that stops the build with a non-zero status. The message is shown to the maintainer."""


class SceneRejected(Exception):
    """A scene that cannot be used at all (for example another projection). Not retried."""


class SceneFailed(Exception):
    """A scene whose download failed READ_ATTEMPTS times."""


# --------------------------------------------------------------------------------------------------
# Arguments


def positive_percent(text: str) -> float:
    value = float(text)
    if not 0 <= value <= 100:
        raise argparse.ArgumentTypeError("must be from 0 to 100")
    return value


def iso_date(text: str) -> str:
    try:
        dt.date.fromisoformat(text)
    except ValueError as exc:
        raise argparse.ArgumentTypeError(f"{text!r} is not a date in the form YYYY-MM-DD") from exc
    return text


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="Build the Imagery Composite from Sentinel-2 L2A scenes.")
    p.add_argument("--start", type=iso_date, help="Imagery Period start date, YYYY-MM-DD (required without --scenes)")
    p.add_argument("--end", type=iso_date, help="Imagery Period end date, YYYY-MM-DD (required without --scenes)")
    p.add_argument("--max-cloud", type=positive_percent, default=40.0, help="maximum scene cloud cover in percent (default 40)")
    p.add_argument("--min-scenes", type=int, default=5, help="stop when fewer scenes remain (default 5)")
    p.add_argument("--max-gap-percent", type=positive_percent, default=1.0, help="stop when the Residual Gap is above this percent (default 1)")
    p.add_argument("--stac-url", default=None, help=f"STAC API (default {DEFAULT_STAC_URL})")
    p.add_argument("--scenes", default=None, help="scenes.json of an earlier run: build from it without a search")
    p.add_argument("--collection", default=None, help=f"STAC collection (default {DEFAULT_COLLECTION}; allowed: {', '.join(ALLOWED_COLLECTIONS)})")
    p.add_argument("--licence-confirmed", default=None, metavar="LICENCE_NAME", help="licence name that allows a collection outside the allowlist")
    p.add_argument("--cache", default=DEFAULT_CACHE, help=f"folder of the downloaded windows (default {DEFAULT_CACHE})")
    p.add_argument("--out-dir", default=DEFAULT_OUT_DIR, help=f"folder for scenes.json, composite.tif and composite-report.json (default {DEFAULT_OUT_DIR})")
    return p


def check_collection(collection: str, licence_confirmed: str | None) -> str:
    """Req 16.6. Returns the licence name to record."""
    if collection in ALLOWED_COLLECTIONS:
        return DEFAULT_LICENCE
    if licence_confirmed and licence_confirmed.strip():
        return licence_confirmed.strip()
    raise PipelineError(
        f"Collection {collection!r} is not on the allowlist ({', '.join(ALLOWED_COLLECTIONS)}). "
        "Read its licence, then run again with --licence-confirmed followed by the licence name."
    )


# --------------------------------------------------------------------------------------------------
# Grid


@dataclass(frozen=True)
class Grid:
    """The 10 m grid of the bounding box in EPSG:32620, snapped outward to multiples of 10 m."""

    minx: float
    maxy: float
    width: int
    height: int

    @property
    def maxx(self) -> float:
        return self.minx + self.width * PIXEL_SIZE

    @property
    def miny(self) -> float:
        return self.maxy - self.height * PIXEL_SIZE

    @property
    def transform(self):
        from rasterio.transform import from_origin

        return from_origin(self.minx, self.maxy, PIXEL_SIZE, PIXEL_SIZE)

    @property
    def key(self) -> str:
        return f"{int(self.minx)}_{int(self.maxy)}_{self.width}x{self.height}"


def make_grid(bbox: tuple[float, float, float, float]) -> Grid:
    from rasterio.warp import transform_bounds

    west, south, east, north = transform_bounds("EPSG:4326", TARGET_CRS, *bbox, densify_pts=21)
    minx = np.floor(west / PIXEL_SIZE) * PIXEL_SIZE
    maxx = np.ceil(east / PIXEL_SIZE) * PIXEL_SIZE
    miny = np.floor(south / PIXEL_SIZE) * PIXEL_SIZE
    maxy = np.ceil(north / PIXEL_SIZE) * PIXEL_SIZE
    return Grid(float(minx), float(maxy), int(round((maxx - minx) / PIXEL_SIZE)), int(round((maxy - miny) / PIXEL_SIZE)))


# --------------------------------------------------------------------------------------------------
# Scenes: search, scenes.json


def open_client(url: str):
    from pystac_client import Client

    return Client.open(url)


def _asset_record(item, key: str, with_scale: bool) -> dict:
    asset = item.assets[key]
    record: dict = {"href": asset.href}
    if with_scale:
        bands = (getattr(asset, "extra_fields", None) or {}).get("raster:bands") or [{}]
        record["scale"] = bands[0].get("scale")
        record["offset"] = bands[0].get("offset")
    return record


def scene_record(item) -> dict:
    """What scenes.json keeps of a STAC item: the id, the date and what the reads need (hrefs, scale, offset)."""
    props = item.properties or {}
    return {
        "id": item.id,
        "datetime": props.get("datetime") or (item.datetime.isoformat() if getattr(item, "datetime", None) else None),
        "cloud_cover": props.get("eo:cloud_cover"),
        "assets": {**{k: _asset_record(item, k, True) for k in BAND_ASSETS}, SCL_ASSET: _asset_record(item, SCL_ASSET, False)},
    }


def search_scenes(client, collection: str, start: str, end: str, max_cloud: float, bbox) -> list[dict]:
    """Req 26.2: the scenes of `collection` that intersect the bounding box in the period, up to `max_cloud` percent cloud."""
    search = client.search(
        collections=[collection],
        bbox=list(bbox),
        datetime=f"{start}T00:00:00Z/{end}T23:59:59Z",
        query={"eo:cloud_cover": {"lte": max_cloud}},
    )
    return sorted((scene_record(item) for item in search.items()), key=lambda s: s["id"])


def load_scenes_file(path: Path) -> dict:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise PipelineError(f"Cannot read the scene list {path}: {exc}") from exc
    scenes = data.get("scenes") if isinstance(data, dict) else None
    if not isinstance(scenes, list) or not all(isinstance(s, dict) and "id" in s and "assets" in s for s in scenes):
        raise PipelineError(f"Scene list {path} is not a scenes.json written by this script. Run without --scenes to create one.")
    return data


# --------------------------------------------------------------------------------------------------
# Windowed reads and cache


def read_window(href: str, grid: Grid) -> np.ndarray:
    """Read the grid window of one band or the SCL from a cloud-optimised GeoTIFF, resampled to the 10 m grid by nearest neighbour.

    Pixels of the grid that lie outside the scene come back as 0 (no data), which classifies as Invalid.
    """
    import rasterio
    from rasterio.enums import Resampling
    from rasterio.windows import from_bounds

    env = {
        "GDAL_DISABLE_READDIR_ON_OPEN": "EMPTY_DIR",
        "CPL_VSIL_CURL_ALLOWED_EXTENSIONS": ".tif,.TIF,.tiff",
        "GDAL_HTTP_MAX_RETRY": "3",
        "GDAL_HTTP_RETRY_DELAY": "1",
    }
    with rasterio.Env(**env), rasterio.open(href) as src:
        epsg = src.crs.to_epsg() if src.crs else None
        if f"EPSG:{epsg}" != TARGET_CRS:
            raise SceneRejected(f"scene is in {src.crs}, not {TARGET_CRS}")
        out = np.zeros((grid.height, grid.width), dtype=src.dtypes[0])
        left, right = max(grid.minx, src.bounds.left), min(grid.maxx, src.bounds.right)
        bottom, top = max(grid.miny, src.bounds.bottom), min(grid.maxy, src.bounds.top)
        if left >= right or bottom >= top:
            return out
        col0 = int(round((left - grid.minx) / PIXEL_SIZE))
        col1 = int(round((right - grid.minx) / PIXEL_SIZE))
        row0 = int(round((grid.maxy - top) / PIXEL_SIZE))
        row1 = int(round((grid.maxy - bottom) / PIXEL_SIZE))
        window = from_bounds(left, bottom, right, top, transform=src.transform)
        out[row0:row1, col0:col1] = src.read(1, window=window, out_shape=(row1 - row0, col1 - col0), resampling=Resampling.nearest)
        return out


def write_cache_file(path: Path, array: np.ndarray, grid: Grid) -> None:
    import rasterio

    path.parent.mkdir(parents=True, exist_ok=True)
    part = path.with_name(path.name + ".part")
    with rasterio.open(
        part, "w", driver="GTiff", height=grid.height, width=grid.width, count=1, dtype=array.dtype,
        crs=TARGET_CRS, transform=grid.transform, compress="deflate", predictor=2, tiled=True, blockxsize=256, blockysize=256,
    ) as dst:
        dst.write(array, 1)
    os.replace(part, path)


def with_retries(fn: Callable[[], np.ndarray], what: str, sleep: Callable[[float], None]) -> np.ndarray:
    last: Exception | None = None
    for attempt in range(1, READ_ATTEMPTS + 1):
        try:
            return fn()
        except SceneRejected:
            raise
        except Exception as exc:  # network and GDAL errors differ by platform
            last = exc
            if attempt < READ_ATTEMPTS:
                sleep(2 ** (attempt - 1))
    raise SceneFailed(f"{what} failed {READ_ATTEMPTS} times: {last}")


def cache_scene(scene: dict, grid: Grid, cache_dir: Path, reader, sleep) -> dict:
    """Make sure the four windows of a scene are in the cache. Returns `{asset: path}` and the scale and offset per band."""
    for key in BAND_ASSETS:
        rec = scene["assets"].get(key)
        if not rec or rec.get("scale") is None or rec.get("offset") is None:
            raise SceneRejected(f"asset {key!r} has no scale and offset in its STAC raster:bands")
    folder = cache_dir / grid.key / scene["id"]
    paths = {}
    for key in (*BAND_ASSETS, SCL_ASSET):
        path = folder / f"{key}.tif"
        if not path.exists():
            href = scene["assets"][key]["href"]
            array = with_retries(lambda h=href: reader(h, grid), f"read of {key} of scene {scene['id']}", sleep)
            write_cache_file(path, array, grid)
        paths[key] = path
    return paths


# --------------------------------------------------------------------------------------------------
# Strips


def composite_strips(scenes: list[dict], cache: dict[str, dict], grid: Grid) -> tuple[np.ndarray, np.ndarray]:
    """Tiered median per strip of rows. Returns the 8-bit RGB array (3, H, W) with 0 in gaps and the tier per pixel (H, W)."""
    import rasterio
    from rasterio.windows import Window

    n = len(scenes)
    scale = np.array([[s["assets"][k]["scale"] for k in BAND_ASSETS] for s in scenes], dtype=np.float32)  # (n, 3)
    offset = np.array([[s["assets"][k]["offset"] for k in BAND_ASSETS] for s in scenes], dtype=np.float32)
    rgb = np.zeros((3, grid.height, grid.width), dtype=np.uint8)
    tier = np.zeros((grid.height, grid.width), dtype=np.uint8)

    with contextlib.ExitStack() as stack:
        scl_ds = [stack.enter_context(rasterio.open(cache[s["id"]][SCL_ASSET])) for s in scenes]
        band_ds = [[stack.enter_context(rasterio.open(cache[s["id"]][k])) for k in BAND_ASSETS] for s in scenes]
        for r0 in range(0, grid.height, STRIP_ROWS):
            r1 = min(grid.height, r0 + STRIP_ROWS)
            h0, h1 = max(0, r0 - DILATE_PIXELS), min(grid.height, r1 + DILATE_PIXELS)
            # The halo rows let the cloud edges widen across the strip border.
            scl = np.stack([ds.read(1, window=Window(0, h0, grid.width, h1 - h0)) for ds in scl_ds])
            classes = classify(scl)[:, r0 - h0 : r0 - h0 + (r1 - r0)]
            gap = np.zeros((r1 - r0, grid.width), dtype=bool)
            for b in range(3):
                dn = np.stack([band_ds[i][b].read(1, window=Window(0, r0, grid.width, r1 - r0)) for i in range(n)])
                refl = dn.astype(np.float32) * scale[:, b, None, None] + offset[:, b, None, None]
                refl[dn == 0] = np.nan  # outside the scene
                result, tier_b = select_composite(refl, classes)
                if b == 0:
                    tier[r0:r1] = tier_b
                gap |= np.isnan(result)
                rgb[b, r0:r1] = stretch(result)
            tier[r0:r1][gap] = TIER_GAP
            rgb[:, r0:r1][:, gap] = 0
    return rgb, tier


def class_shares(tier: np.ndarray) -> dict[str, float]:
    total = tier.size
    counts = np.bincount(tier.ravel(), minlength=4)
    pct = lambda c: round(100.0 * float(c) / total, 4)  # noqa: E731
    return {
        "clear": pct(counts[TIER_CLEAR]),
        "marginal": pct(counts[TIER_MARGINAL]),
        "cloudy": pct(counts[TIER_CLOUDY]),
        "residual_gap": pct(counts[TIER_GAP]),
    }


def fill_gaps(rgb: np.ndarray, tier: np.ndarray) -> dict[str, float]:
    """Req 26.11. Fill each gap from neighbours within 5 pixels, then give what remains the neutral grey. Changes `rgb` in place."""
    from rasterio.fill import fillnodata

    gap = tier == TIER_GAP
    total = tier.size
    if not gap.any():
        return {"filled_percent": 0.0, "neutral_grey_percent": 0.0}
    mask = np.where(gap, 0, 255).astype(np.uint8)
    for b in range(3):
        rgb[b] = fillnodata(rgb[b], mask=mask, max_search_distance=MAX_FILL_DISTANCE, smoothing_iterations=0)
    # Filling the mask itself shows which gap pixels were reached: they turn non-zero.
    reached = fillnodata(mask, mask=mask, max_search_distance=MAX_FILL_DISTANCE, smoothing_iterations=0) != 0
    left = gap & ~reached
    rgb[:, left] = NEUTRAL_GREY
    return {
        "filled_percent": round(100.0 * float((gap & reached).sum()) / total, 4),
        "neutral_grey_percent": round(100.0 * float(left.sum()) / total, 4),
    }


def luminance_percentiles(rgb: np.ndarray) -> dict[str, float]:
    """2nd and 98th percentile of the relative luminance (0 to 1) of the composite averaged over 16 x 16 pixel blocks (about 160 m)."""
    _, h, w = rgb.shape
    bh, bw = h // LUMINANCE_BLOCK, w // LUMINANCE_BLOCK
    if bh == 0 or bw == 0:
        small = rgb.reshape(3, -1).astype(np.float64)
    else:
        crop = rgb[:, : bh * LUMINANCE_BLOCK, : bw * LUMINANCE_BLOCK].astype(np.float64)
        small = crop.reshape(3, bh, LUMINANCE_BLOCK, bw, LUMINANCE_BLOCK).mean(axis=(2, 4)).reshape(3, -1)
    c = small / 255.0
    lin = np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
    y = 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]
    p02, p98 = np.percentile(y, [2, 98])
    return {"p02": round(float(p02), 5), "p98": round(float(p98), 5)}


def write_composite(path: Path, rgb: np.ndarray, grid: Grid) -> None:
    import rasterio
    from rasterio.windows import Window

    path.parent.mkdir(parents=True, exist_ok=True)
    with rasterio.open(
        path, "w", driver="GTiff", height=grid.height, width=grid.width, count=3, dtype="uint8", crs=TARGET_CRS,
        transform=grid.transform, compress="deflate", predictor=2, tiled=True, blockxsize=256, blockysize=256, photometric="RGB",
    ) as dst:
        for r0 in range(0, grid.height, STRIP_ROWS):
            r1 = min(grid.height, r0 + STRIP_ROWS)
            dst.write(rgb[:, r0:r1], window=Window(0, r0, grid.width, r1 - r0))


# --------------------------------------------------------------------------------------------------
# Report and run


def tool_versions() -> dict[str, str]:
    versions = {"python": platform.python_version(), "numpy": np.__version__}
    try:
        import rasterio

        versions["rasterio"] = rasterio.__version__
        versions["gdal"] = rasterio.__gdal_version__
    except ImportError:
        versions["rasterio"] = "not installed"
    try:
        import pystac_client

        versions["pystac_client"] = pystac_client.__version__
    except ImportError:
        versions["pystac_client"] = "not installed"
    return versions


def write_report(out_dir: Path, report: dict) -> Path:
    out_dir.mkdir(parents=True, exist_ok=True)
    path = out_dir / "composite-report.json"
    path.write_text(json.dumps(report, indent=2, sort_keys=False) + "\n", encoding="utf-8")
    return path


def too_few_message(count: int, minimum: int, start: str, end: str, max_cloud: float, skipped: int = 0) -> str:
    extra = f" ({skipped} skipped after failed reads)" if skipped else ""
    return (
        f"Only {count} scenes remain{extra}, fewer than the minimum of {minimum} (--min-scenes). "
        f"Use a longer period than {start} to {end}, or raise --max-cloud above {max_cloud:g}."
    )


def run(args: argparse.Namespace, *, client=None, reader=None, sleep=time.sleep, bbox=BBOX, log=print) -> dict:
    """Run the whole composite build and return the report. Raises PipelineError for every stop condition."""
    reader = reader or read_window
    out_dir = Path(args.out_dir)
    cache_dir = Path(args.cache)
    collection = args.collection
    stac_url = args.stac_url
    start, end = args.start, args.end
    scenes_file = None
    if args.scenes:
        scenes_file = load_scenes_file(Path(args.scenes))
        collection = collection or scenes_file.get("collection")
        stac_url = stac_url or scenes_file.get("stac_url")
        period = scenes_file.get("period") or {}
        start, end = start or period.get("start"), end or period.get("end")
    collection = collection or DEFAULT_COLLECTION
    stac_url = stac_url or DEFAULT_STAC_URL
    licence = check_collection(collection, args.licence_confirmed)
    if not start or not end:
        raise PipelineError("The Imagery Period is missing. Give --start and --end (YYYY-MM-DD), or --scenes with a file that holds the period.")
    if start > end:
        raise PipelineError(f"Imagery Period start {start} is after end {end}.")

    report: dict = {
        "report_version": 1,
        "status": "failed",
        "stac_url": stac_url,
        "collection": collection,
        "licence": licence,
        "period": {"start": start, "end": end},
        "bbox": list(bbox),
        "build_date": dt.date.today().isoformat(),
        "tool_versions": tool_versions(),
        "stretch": dict(STRETCH_CONSTANTS),
        "skipped_scenes": [],
    }
    try:
        # 1. scene list
        if scenes_file is not None:
            scenes = list(scenes_file["scenes"])
            log(f"Using {len(scenes)} scenes from {args.scenes}, no search.")
        else:
            client = client or open_client(stac_url)
            log(f"Searching {stac_url} for {collection}, {start} to {end}, cloud cover up to {args.max_cloud:g} percent.")
            scenes = search_scenes(client, collection, start, end, args.max_cloud, bbox)
            out_dir.mkdir(parents=True, exist_ok=True)
            (out_dir / "scenes.json").write_text(
                json.dumps(
                    {"collection": collection, "stac_url": stac_url, "period": {"start": start, "end": end}, "max_cloud": args.max_cloud, "scenes": scenes},
                    indent=2,
                ) + "\n",
                encoding="utf-8",
            )
            log(f"Found {len(scenes)} scenes. The list is in {out_dir / 'scenes.json'}.")
        report["scenes_requested"] = len(scenes)
        if len(scenes) < args.min_scenes:
            raise PipelineError(too_few_message(len(scenes), args.min_scenes, start, end, args.max_cloud))

        # 2. windows into the cache
        grid = make_grid(bbox)
        cache: dict[str, dict] = {}
        used: list[dict] = []
        for i, scene in enumerate(scenes, 1):
            try:
                cache[scene["id"]] = cache_scene(scene, grid, cache_dir, reader, sleep)
                used.append(scene)
                log(f"[{i}/{len(scenes)}] {scene['id']} ready")
            except (SceneFailed, SceneRejected) as exc:
                report["skipped_scenes"].append({"id": scene["id"], "reason": str(exc)})
                log(f"[{i}/{len(scenes)}] {scene['id']} skipped: {exc}")
        if len(used) < args.min_scenes:
            raise PipelineError(too_few_message(len(used), args.min_scenes, start, end, args.max_cloud, len(report["skipped_scenes"])))
        report["scene_count"] = len(used)
        report["scenes"] = [{"id": s["id"], "datetime": s.get("datetime")} for s in used]
        report["sensing_dates"] = sorted(str(s["datetime"])[:10] for s in used if s.get("datetime"))

        # 3. tiered median
        log(f"Compositing {len(used)} scenes in strips of {STRIP_ROWS} rows over {grid.width} x {grid.height} pixels.")
        rgb, tier = composite_strips(used, cache, grid)
        shares = class_shares(tier)
        report["class_share_percent"] = shares
        log("Source classes: " + ", ".join(f"{k} {v:.4f} %" for k, v in shares.items()))
        if shares["residual_gap"] > args.max_gap_percent:
            raise PipelineError(
                f"Residual Gap is {shares['residual_gap']:.4f} percent, above the limit of {args.max_gap_percent:g} (--max-gap-percent). "
                "Use a longer period, raise --max-cloud, or raise the limit if the gaps are acceptable."
            )

        # 4. gaps, 5. stretch is already applied, write
        report["gap_fill"] = {"tool": "rasterio.fill.fillnodata (GDALFillNodata)", "max_search_distance_px": MAX_FILL_DISTANCE, **fill_gaps(rgb, tier)}
        report["luminance"] = luminance_percentiles(rgb)
        report["grid"] = {
            "crs": TARGET_CRS, "pixel_size_m": PIXEL_SIZE, "width": grid.width, "height": grid.height,
            "bounds": [grid.minx, grid.miny, grid.maxx, grid.maxy],
        }
        write_composite(out_dir / "composite.tif", rgb, grid)
        report["status"] = "ok"
        return report
    except PipelineError as exc:
        report["error"] = str(exc)
        raise
    finally:
        write_report(out_dir, report)


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    try:
        report = run(args)
    except PipelineError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    print(f"Composite written to {Path(args.out_dir) / 'composite.tif'}. Report: {Path(args.out_dir) / 'composite-report.json'}")
    if report["skipped_scenes"]:
        print(f"{len(report['skipped_scenes'])} scenes were skipped, see the report.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
