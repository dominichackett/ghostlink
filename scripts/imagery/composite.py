"""Pure compositing functions of the Imagery Pipeline (ghostlink-admin-maps Req 26.8-26.11, 26.13).

No file or network access here. `build_composite.py` calls these per strip of rows, and
`tests/test_composite_properties.py` tests them with pytest and Hypothesis.

Class codes
-----------
One small integer per observation. The Cloudy codes are the SCL values 3, 8 and 9 themselves, so the
cloud rank order of Req 26.10 (3, then 8, then 9) is the numeric order.

    0  INVALID    SCL 0 (no data), 1 (saturated or defective), and any value outside the SCL table
    1  CLEAR      SCL 4 (vegetation), 5 (not vegetated), 6 (water)
    2  MARGINAL   SCL 2 (dark area), 7 (unclassified), 10 (thin cirrus)
    3  CLOUDY     SCL 3 (cloud shadow)
    8  CLOUDY     SCL 8 (cloud medium probability)
    9  CLOUDY     SCL 9 (cloud high probability)
"""

from __future__ import annotations

import warnings

import numpy as np

INVALID = 0
CLEAR = 1
MARGINAL = 2
CLOUDY_RANKS = (3, 8, 9)

# `select_composite` reports which tier supplied each pixel.
TIER_GAP = 0
TIER_CLEAR = 1
TIER_MARGINAL = 2
TIER_CLOUDY = 3

# Req 26.9: Cloudy and thin cirrus areas are widened by 2 pixels (20 m at 10 m pixels).
DILATE_PIXELS = 2

# Req 26.13: the colour stretch constants are defined here once and written into the tileset metadata.
REFLECTANCE_MAX = 0.30
GAMMA = 2.2
NEUTRAL_GREY = 128
STRETCH_CONSTANTS = {"reflectance_min": 0.0, "reflectance_max": REFLECTANCE_MAX, "gamma": GAMMA, "neutral_grey": NEUTRAL_GREY}

_SCL_CLEAR = (4, 5, 6)
_SCL_MARGINAL = (2, 7, 10)
_SCL_CIRRUS = 10


def _dilate(mask: np.ndarray, radius: int) -> np.ndarray:
    """Binary dilation by a square of `(2 * radius + 1)` pixels on the last two axes. Pixels outside the array are False."""
    out = mask.copy()
    rows, cols = mask.shape[-2], mask.shape[-1]
    for axis, size in ((-2, rows), (-1, cols)):
        acc = out.copy()
        for shift in range(1, radius + 1):
            if shift >= size:
                break
            lo = [slice(None)] * out.ndim
            hi = [slice(None)] * out.ndim
            lo[axis] = slice(shift, None)
            hi[axis] = slice(None, -shift)
            acc[tuple(lo)] |= out[tuple(hi)]
            acc[tuple(hi)] |= out[tuple(lo)]
        out = acc
    return out


def classify(scl: np.ndarray) -> np.ndarray:
    """Map Scene Classification Layer values to class codes (uint8), with cloud edges widened (Req 26.8, 26.9).

    The array may have any number of leading axes. The last two axes are rows and columns.
    A Clear pixel within 2 pixels of a Cloudy or thin cirrus pixel becomes Marginal, so that a cloud
    edge enters the composite only when no Clear observation exists. Cloudy and Marginal pixels keep
    their class, and Invalid pixels stay Invalid.
    """
    scl = np.asarray(scl)
    out = np.zeros(scl.shape, dtype=np.uint8)
    out[np.isin(scl, _SCL_CLEAR)] = CLEAR
    out[np.isin(scl, _SCL_MARGINAL)] = MARGINAL
    for rank in CLOUDY_RANKS:
        out[scl == rank] = rank
    cloud_or_cirrus = np.isin(scl, CLOUDY_RANKS) | (scl == _SCL_CIRRUS)
    if cloud_or_cirrus.any():
        near = _dilate(cloud_or_cirrus, DILATE_PIXELS)
        out[near & (out == CLEAR)] = MARGINAL
    return out


def _tier_median(values: np.ndarray, mask: np.ndarray) -> np.ndarray:
    """Median over axis 0 of the observations selected by `mask`. NaN where none is selected."""
    data = np.where(mask, values, np.nan)
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)  # "All-NaN slice" is the expected empty case
        return np.nanmedian(data, axis=0)


def select_composite(values: np.ndarray, classes: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Per pixel tiered median over observations (Req 26.10, 26.11).

    `values` has the observations on axis 0, then any further axes (for example rows and columns,
    or one band axis). `classes` holds one class code per observation and may omit trailing axes of
    `values`. Non-finite values count as Invalid.

    Returns `(result, tier)`:
      * `result`: median of the Clear observations; else of the Marginal observations; else of the
        Cloudy observations of the lowest rank (3, then 8, then 9); NaN for a Residual Gap.
      * `tier`: uint8 with TIER_CLEAR, TIER_MARGINAL, TIER_CLOUDY or TIER_GAP for each pixel.

    The result does not depend on the order of the observations.
    """
    values = np.asarray(values)
    if not np.issubdtype(values.dtype, np.floating):
        values = values.astype(np.float64)
    classes = np.asarray(classes)
    if classes.ndim < values.ndim:
        classes = classes.reshape(classes.shape + (1,) * (values.ndim - classes.ndim))
    classes = np.broadcast_to(classes, values.shape)

    finite = np.isfinite(values)
    clear = (classes == CLEAR) & finite
    marginal = (classes == MARGINAL) & finite
    cloudy = np.isin(classes, CLOUDY_RANKS) & finite

    has_clear = clear.any(axis=0)
    has_marginal = marginal.any(axis=0) & ~has_clear
    has_cloudy = cloudy.any(axis=0) & ~has_clear & ~has_marginal

    result = np.full(values.shape[1:], np.nan, dtype=values.dtype)
    tier = np.zeros(values.shape[1:], dtype=np.uint8)

    if has_clear.any():
        result = np.where(has_clear, _tier_median(values, clear), result)
        tier = np.where(has_clear, TIER_CLEAR, tier)
    if has_marginal.any():
        result = np.where(has_marginal, _tier_median(values, marginal), result)
        tier = np.where(has_marginal, TIER_MARGINAL, tier)
    if has_cloudy.any():
        lowest = np.where(cloudy, classes, 255).min(axis=0)
        result = np.where(has_cloudy, _tier_median(values, cloudy & (classes == lowest)), result)
        tier = np.where(has_cloudy, TIER_CLOUDY, tier)
    return result.astype(values.dtype, copy=False), tier.astype(np.uint8, copy=False)


def stretch(reflectance):
    """Fixed colour stretch to 8 bits (Req 26.13): `round(255 * clamp(r / 0.30, 0, 1) ** (1 / 2.2))`.

    Monotonic and bounded for every input (Property 26). Rounds halves up. NaN maps to 0, because a
    gap never reaches this function with a meaningful value. A scalar input returns an int, an array
    input returns a uint8 array.
    """
    r = np.asarray(reflectance, dtype=np.float64)
    with np.errstate(over="ignore"):  # a huge input overflows to inf, which the clamp handles
        unit = np.clip(np.nan_to_num(r / REFLECTANCE_MAX, nan=0.0), 0.0, 1.0)
    out = np.floor(255.0 * unit ** (1.0 / GAMMA) + 0.5)
    out = np.clip(out, 0, 255).astype(np.uint8)
    return int(out) if out.ndim == 0 else out
