"""Unit tests of build_composite.py with a stubbed STAC client and tiny synthetic rasters (task 31.5).

Nothing here touches the network. Scene files are small GeoTIFFs written under pytest's tmp_path.
"""

import json
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest
import rasterio
from rasterio.transform import from_origin

import build_composite as bc
from composite import stretch

# About 520 m by 500 m, so the grid is roughly 52 x 50 pixels.
TINY_BBOX = (-61.5, 10.5, -61.4953, 10.5045)


class FakeAsset:
    def __init__(self, href, scale=None, offset=None):
        self.href = href
        self.extra_fields = {"raster:bands": [{"scale": scale, "offset": offset}]} if scale is not None else {}


class FakeItem:
    def __init__(self, sid, assets, datetime="2025-02-01T14:00:00Z", cloud=10.0):
        self.id = sid
        self.properties = {"datetime": datetime, "eo:cloud_cover": cloud}
        self.assets = assets
        self.datetime = None


class FakeClient:
    def __init__(self, items):
        self.items = items
        self.calls = []

    def search(self, **kwargs):
        self.calls.append(kwargs)
        return SimpleNamespace(items=lambda: iter(self.items))


class NoSearchClient:
    def search(self, **kwargs):  # pragma: no cover - failing is the point
        raise AssertionError("--scenes must not search")


def write_tif(path: Path, array: np.ndarray, left: float, top: float, res: float):
    path.parent.mkdir(parents=True, exist_ok=True)
    with rasterio.open(
        path, "w", driver="GTiff", height=array.shape[0], width=array.shape[1], count=1, dtype=array.dtype,
        crs="EPSG:32620", transform=from_origin(left, top, res, res),
    ) as dst:
        dst.write(array, 1)


def make_scene(root: Path, sid: str, grid: bc.Grid, dn: int, scl_fn=None) -> FakeItem:
    """A scene that covers the grid with margin: bands at 10 m, SCL at 20 m. `scl_fn(rows, cols)` may return the SCL array."""
    left = np.floor((grid.minx - 100) / 20) * 20
    top = np.ceil((grid.maxy + 100) / 20) * 20
    width_m = (np.ceil((grid.maxx + 100) / 20) * 20) - left
    height_m = top - (np.floor((grid.miny - 100) / 20) * 20)
    rows10, cols10 = int(height_m / 10), int(width_m / 10)
    assets = {}
    for key in bc.BAND_ASSETS:
        p = root / sid / f"{key}.tif"
        write_tif(p, np.full((rows10, cols10), dn, dtype=np.uint16), left, top, 10)
        assets[key] = FakeAsset(str(p), scale=0.0001, offset=0.0)
    rows20, cols20 = rows10 // 2, cols10 // 2
    scl = np.full((rows20, cols20), 4, dtype=np.uint8) if scl_fn is None else scl_fn(rows20, cols20, left, top, grid)
    p = root / sid / "scl.tif"
    write_tif(p, scl, left, top, 20)
    assets["scl"] = FakeAsset(str(p))
    return FakeItem(sid, assets)


def parse(tmp_path: Path, *extra: str):
    return bc.build_parser().parse_args(
        ["--start", "2025-01-01", "--end", "2025-03-31", "--min-scenes", "2", "--cache", str(tmp_path / "cache"), "--out-dir", str(tmp_path / "out"), *extra]
    )


def run(args, **kw):
    return bc.run(args, bbox=TINY_BBOX, sleep=lambda s: None, log=lambda m: None, **kw)


@pytest.fixture()
def grid():
    return bc.make_grid(TINY_BBOX)


def test_happy_path_writes_composite_and_report(tmp_path, grid):
    items = [make_scene(tmp_path / "src", f"S{i}", grid, dn=1000 + 500 * i) for i in range(3)]
    client = FakeClient(items)
    report = run(parse(tmp_path), client=client)

    call = client.calls[0]
    assert call["collections"] == ["sentinel-2-l2a"]
    assert call["query"] == {"eo:cloud_cover": {"lte": 40.0}}
    assert call["bbox"] == list(TINY_BBOX)

    assert report["status"] == "ok" and report["scene_count"] == 3
    assert report["class_share_percent"]["clear"] == 100.0
    assert report["class_share_percent"]["residual_gap"] == 0.0
    assert report["sensing_dates"] == ["2025-02-01"] * 3
    assert report["stretch"]["reflectance_max"] == 0.30 and report["stretch"]["gamma"] == 2.2
    assert {"python", "numpy", "rasterio", "gdal"} <= set(report["tool_versions"])
    assert 0 <= report["luminance"]["p02"] <= report["luminance"]["p98"] <= 1
    scenes = json.loads((tmp_path / "out" / "scenes.json").read_text())
    assert [s["id"] for s in scenes["scenes"]] == ["S0", "S1", "S2"]
    assert json.loads((tmp_path / "out" / "composite-report.json").read_text())["status"] == "ok"

    with rasterio.open(tmp_path / "out" / "composite.tif") as ds:
        assert ds.crs.to_epsg() == 32620 and ds.count == 3 and ds.dtypes[0] == "uint8"
        assert (ds.width, ds.height) == (grid.width, grid.height)
        # Median of DN 1000, 1500, 2000 is 1500, reflectance 0.15.
        assert (ds.read() == stretch(0.15)).all()


def test_too_few_scenes_stops_with_the_count(tmp_path, grid):
    client = FakeClient([make_scene(tmp_path / "src", f"S{i}", grid, 1000) for i in range(2)])
    with pytest.raises(bc.PipelineError) as err:
        run(parse(tmp_path, "--min-scenes", "5"), client=client)
    assert "Only 2 scenes" in str(err.value)
    assert "longer period" in str(err.value) and "--max-cloud" in str(err.value)
    assert json.loads((tmp_path / "out" / "composite-report.json").read_text())["status"] == "failed"


def test_scenes_file_skips_the_search_and_reuses_the_cache(tmp_path, grid):
    items = [make_scene(tmp_path / "src", f"S{i}", grid, 1000 + 100 * i) for i in range(3)]
    run(parse(tmp_path), client=FakeClient(items))
    scenes_file = tmp_path / "out" / "scenes.json"

    reads = []

    def counting_reader(href, g):
        reads.append(href)
        return bc.read_window(href, g)

    args = bc.build_parser().parse_args(
        ["--scenes", str(scenes_file), "--min-scenes", "2", "--cache", str(tmp_path / "cache"), "--out-dir", str(tmp_path / "out2")]
    )
    report = run(args, client=NoSearchClient(), reader=counting_reader)
    assert report["status"] == "ok" and report["period"] == {"start": "2025-01-01", "end": "2025-03-31"}
    assert reads == []  # Req 26.18: every window came from the cache


def test_scene_that_fails_three_times_is_skipped_and_reported(tmp_path, grid):
    good = [make_scene(tmp_path / "src", f"S{i}", grid, 1200) for i in range(2)]
    bad = make_scene(tmp_path / "src", "BAD", grid, 1200)
    for asset in bad.assets.values():
        asset.href = str(tmp_path / "does-not-exist.tif")
    attempts = {}

    def reader(href, g):
        attempts[href] = attempts.get(href, 0) + 1
        return bc.read_window(href, g)

    report = run(parse(tmp_path), client=FakeClient([*good, bad]), reader=reader)
    assert attempts[str(tmp_path / "does-not-exist.tif")] == 3
    assert report["scene_count"] == 2
    assert [s["id"] for s in report["skipped_scenes"]] == ["BAD"]
    assert "3 times" in report["skipped_scenes"][0]["reason"]


def test_skipped_scenes_count_against_the_minimum(tmp_path, grid):
    good = [make_scene(tmp_path / "src", f"S{i}", grid, 1200) for i in range(2)]
    bad = make_scene(tmp_path / "src", "BAD", grid, 1200)
    bad.assets["red"].href = str(tmp_path / "missing.tif")
    with pytest.raises(bc.PipelineError) as err:
        run(parse(tmp_path, "--min-scenes", "3"), client=FakeClient([*good, bad]))
    assert "Only 2 scenes" in str(err.value) and "1 skipped" in str(err.value)
    report = json.loads((tmp_path / "out" / "composite-report.json").read_text())
    assert [s["id"] for s in report["skipped_scenes"]] == ["BAD"]


def test_scene_without_scale_and_offset_is_skipped(tmp_path, grid):
    good = [make_scene(tmp_path / "src", f"S{i}", grid, 1200) for i in range(2)]
    odd = make_scene(tmp_path / "src", "NOSCALE", grid, 1200)
    odd.assets["green"] = FakeAsset(odd.assets["green"].href)  # no raster:bands
    report = run(parse(tmp_path), client=FakeClient([*good, odd]))
    assert [s["id"] for s in report["skipped_scenes"]] == ["NOSCALE"]
    assert "scale and offset" in report["skipped_scenes"][0]["reason"]


def half_invalid(rows, cols, left, top, grid):
    scl = np.full((rows, cols), 4, dtype=np.uint8)
    scl[:, : cols // 2] = 0  # the left half has no valid observation in any scene
    return scl


def test_residual_gap_above_the_limit_stops(tmp_path, grid):
    items = [make_scene(tmp_path / "src", f"S{i}", grid, 1200, half_invalid) for i in range(2)]
    with pytest.raises(bc.PipelineError) as err:
        run(parse(tmp_path), client=FakeClient(items))
    assert "Residual Gap" in str(err.value) and "--max-gap-percent" in str(err.value)
    assert not (tmp_path / "out" / "composite.tif").exists()


def test_gaps_within_the_limit_are_filled_then_grey(tmp_path, grid):
    items = [make_scene(tmp_path / "src", f"S{i}", grid, 1200, half_invalid) for i in range(2)]
    report = run(parse(tmp_path, "--max-gap-percent", "100"), client=FakeClient(items))
    assert 40 < report["class_share_percent"]["residual_gap"] < 60
    assert report["gap_fill"]["filled_percent"] > 0 and report["gap_fill"]["neutral_grey_percent"] > 0
    with rasterio.open(tmp_path / "out" / "composite.tif") as ds:
        data = ds.read()
    valid_value = stretch(0.12)
    assert (data[:, :, -1] == valid_value).all()  # valid side untouched
    assert (data[:, :, 0] == 128).all()  # far from valid pixels: neutral grey
    boundary = data[:, :, : grid.width // 2 + 2]
    assert (boundary == valid_value).any() and (boundary == 128).any()


@pytest.mark.parametrize("collection", ["sentinel-2-l2a", "sentinel-2-c1-l2a"])
def test_allowlisted_collections_need_no_flag(collection):
    assert bc.check_collection(collection, None) == bc.DEFAULT_LICENCE


def test_unlisted_collection_is_refused_without_the_flag():
    with pytest.raises(bc.PipelineError) as err:
        bc.check_collection("landsat-c2-l2", None)
    assert "--licence-confirmed" in str(err.value)
    with pytest.raises(bc.PipelineError):
        bc.check_collection("landsat-c2-l2", "   ")
    assert bc.check_collection("landsat-c2-l2", "USGS public domain") == "USGS public domain"


def test_run_refuses_an_unlisted_collection_before_any_search(tmp_path):
    args = parse(tmp_path, "--collection", "other-collection")
    with pytest.raises(bc.PipelineError):
        run(args, client=NoSearchClient())


def test_period_is_required_without_a_scenes_file(tmp_path):
    args = bc.build_parser().parse_args(["--out-dir", str(tmp_path / "out")])
    with pytest.raises(bc.PipelineError) as err:
        run(args, client=NoSearchClient())
    assert "--start" in str(err.value)
