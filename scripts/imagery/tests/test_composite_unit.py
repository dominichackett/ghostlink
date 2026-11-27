"""Unit tests of `classify` and the constants of `stretch` (ghostlink-admin-maps Req 26.8, 26.9, 26.13)."""

import numpy as np

from composite import CLEAR, INVALID, MARGINAL, classify, select_composite, stretch


def test_classify_maps_every_scl_value():
    expected = {0: INVALID, 1: INVALID, 2: MARGINAL, 3: 3, 4: CLEAR, 5: CLEAR, 6: CLEAR, 7: MARGINAL, 8: 8, 9: 9, 10: MARGINAL, 11: INVALID}
    for value, want in expected.items():
        # A scene of one value, so that no neighbour widens a cloud edge over it.
        classes = classify(np.full((5, 5), value, dtype=np.uint8))
        assert classes.shape == (5, 5)
        assert (classes == want).all(), value


def test_classify_widens_cloud_edges_by_two_pixels():
    scl = np.full((9, 9), 4, dtype=np.uint8)  # vegetation
    scl[4, 4] = 9  # one high probability cloud pixel
    classes = classify(scl)
    assert classes[4, 4] == 9
    # The 5 x 5 block around the cloud is no longer Clear, and the ring beyond it is.
    assert (classes[2:7, 2:7][classes[2:7, 2:7] != 9] == MARGINAL).all()
    assert classes[1, 4] == CLEAR and classes[4, 7] == CLEAR and classes[0, 0] == CLEAR


def test_classify_widens_around_thin_cirrus():
    scl = np.full((7, 7), 5, dtype=np.uint8)
    scl[3, 3] = 10
    classes = classify(scl)
    assert classes[3, 3] == MARGINAL and classes[1, 3] == MARGINAL and classes[0, 3] == CLEAR


def test_classify_keeps_leading_axes():
    scl = np.full((2, 5, 5), 4, dtype=np.uint8)
    scl[1, 2, 2] = 8
    classes = classify(scl)
    assert (classes[0] == CLEAR).all()  # the cloud in scene 1 does not touch scene 0
    assert classes[1, 2, 2] == 8 and classes[1, 0, 0] == MARGINAL


def test_select_composite_prefers_lowest_cloud_rank():
    values = np.array([[0.9], [0.5], [0.1]])
    classes = np.array([9, 8, 3])
    result, tier = select_composite(values, classes)
    assert result[0] == 0.1 and tier[0] == 3
    result, _ = select_composite(values[:2], classes[:2])
    assert result[0] == 0.5


def test_select_composite_all_invalid_is_a_gap():
    result, tier = select_composite(np.array([[0.2], [0.3]]), np.array([INVALID, INVALID]))
    assert np.isnan(result[0]) and tier[0] == 0


def test_stretch_known_values():
    assert stretch(0.0) == 0
    assert stretch(-0.5) == 0
    assert stretch(0.30) == 255
    assert stretch(1.0) == 255
    assert stretch(0.15) == round(255 * 0.5 ** (1 / 2.2))
