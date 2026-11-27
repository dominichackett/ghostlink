"""Property tests of the composite functions (ghostlink-admin-maps tasks 31.2 and 31.3).

Run with `npm run map:imagery:test`. Hypothesis runs at least 100 examples per property.
"""

import statistics

import numpy as np
from hypothesis import given, settings
from hypothesis import strategies as st

from composite import (
    CLEAR,
    INVALID,
    MARGINAL,
    TIER_CLEAR,
    TIER_CLOUDY,
    TIER_GAP,
    TIER_MARGINAL,
    stretch,
    select_composite,
)

PBT = settings(max_examples=200, deadline=None, database=None)

BANDS = 3
reflectance_value = st.floats(min_value=-0.1, max_value=1.2, allow_nan=False, allow_infinity=False)
observation = st.tuples(
    st.lists(reflectance_value, min_size=BANDS, max_size=BANDS),
    st.sampled_from([INVALID, CLEAR, MARGINAL, 3, 8, 9]),
)
observations = st.lists(observation, min_size=1, max_size=14)


def run(obs):
    values = np.array([v for v, _ in obs], dtype=np.float64)  # shape (n, BANDS)
    classes = np.array([c for _, c in obs], dtype=np.uint8)  # shape (n,)
    return select_composite(values, classes)


def expected(obs):
    """Reference implementation with plain Python, written from Req 26.10 and 26.11."""
    for tier, wanted in ((TIER_CLEAR, [CLEAR]), (TIER_MARGINAL, [MARGINAL])):
        chosen = [v for v, c in obs if c in wanted]
        if chosen:
            return [statistics.median(v[b] for v in chosen) for b in range(BANDS)], tier
    cloudy = [(v, c) for v, c in obs if c in (3, 8, 9)]
    if cloudy:
        lowest = min(c for _, c in cloudy)
        chosen = [v for v, c in cloudy if c == lowest]
        return [statistics.median(v[b] for v in chosen) for b in range(BANDS)], TIER_CLOUDY
    return None, TIER_GAP


@PBT
@given(obs=observations, data=st.data())
def test_property_25_composite_selection_ignores_order_and_prefers_clear(obs, data):
    """Feature: ghostlink-admin-maps, Property 25: Composite selection ignores observation order and prefers clear observations

    **Validates: Requirements 26.8, 26.10, 26.11, 26.22**
    """
    result, tier = run(obs)
    shuffled = data.draw(st.permutations(obs))
    result2, tier2 = run(shuffled)

    # Same result for every order of the observations.
    np.testing.assert_array_equal(result, result2)
    np.testing.assert_array_equal(tier, tier2)

    # Tiered median, derived only from Clear observations whenever one exists.
    want, want_tier = expected(obs)
    assert int(tier[0]) == want_tier
    if want is None:
        assert np.isnan(result).all()
    else:
        np.testing.assert_allclose(result, want, rtol=0, atol=1e-12)


@PBT
@given(
    clear=st.lists(st.lists(reflectance_value, min_size=BANDS, max_size=BANDS), min_size=1, max_size=6),
    others=st.lists(observation, max_size=8),
)
def test_property_25_clear_observations_dominate(clear, others):
    """Feature: ghostlink-admin-maps, Property 25: Composite selection ignores observation order and prefers clear observations

    Adding Marginal, Cloudy and Invalid observations never changes a result that has a Clear observation.

    **Validates: Requirements 26.10, 26.22**
    """
    only_clear = [(v, CLEAR) for v in clear]
    others = [(v, c) for v, c in others if c != CLEAR]
    base, _ = run(only_clear)
    mixed, tier = run(only_clear + others)
    assert int(tier[0]) == TIER_CLEAR
    np.testing.assert_array_equal(base, mixed)


@PBT
@given(
    a=st.floats(allow_nan=False, allow_infinity=True),
    b=st.floats(allow_nan=False, allow_infinity=True),
)
def test_property_26_stretch_is_monotonic_and_bounded(a, b):
    """Feature: ghostlink-admin-maps, Property 26: Colour stretch is monotonic and bounded

    **Validates: Requirements 26.13, 26.23**
    """
    lo, hi = min(a, b), max(a, b)
    s_lo, s_hi = stretch(lo), stretch(hi)
    assert isinstance(s_lo, int) and isinstance(s_hi, int)
    assert 0 <= s_lo <= 255
    assert 0 <= s_hi <= 255
    assert s_lo <= s_hi


@PBT
@given(values=st.lists(st.floats(min_value=-1, max_value=2, allow_nan=False), min_size=2, max_size=50))
def test_property_26_stretch_array_matches_scalar_and_is_sorted(values):
    """Feature: ghostlink-admin-maps, Property 26: Colour stretch is monotonic and bounded

    The array path gives the same bytes as the scalar path, and sorting the input sorts the output.

    **Validates: Requirements 26.13, 26.23**
    """
    arr = np.sort(np.array(values))
    out = stretch(arr)
    assert out.dtype == np.uint8
    assert [int(x) for x in out] == [stretch(float(x)) for x in arr]
    assert (np.diff(out.astype(int)) >= 0).all()
