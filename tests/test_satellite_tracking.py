import math
import io
from datetime import datetime, timedelta, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from types import SimpleNamespace
from uuid import UUID
from urllib.error import HTTPError

from backend.app.tracking.catalog import CatalogNotModified, parse_catalog, read_catalog_source
from backend.app.tracking.geometry import (
    azel_to_xyz, dot_product,
    _geodetic_to_ecef, _greenwich_sidereal_time_rad, _teme_to_ecef,
    plausible_orbital_state, continuous_samples,
)
from backend.app.tracking.models import ObserverLocation
from backend.app.tracking.tle import TleTracker


TLE = """STARLINK-1008
1 44714U 19074B   26099.22928607  .00054937  00000+0  16277-2 0  9995
2 44714  53.1564  36.4081 0003183 135.8043 224.3215 15.34349491353550
"""


class TrackingTests(unittest.TestCase):
    def setUp(self):
        self.tracker = TleTracker("unused", cache_path=Path("/nonexistent/starl-test.tle"))
        self.sat = parse_catalog(TLE)[0]
        self.tracker._satellites = [self.sat]
        self.when = self.sat.epoch
        _, position, _ = self.sat.satrec.sgp4(self.sat.satrec.jdsatepoch, self.sat.satrec.jdsatepochF)
        x, y, z = _teme_to_ecef(position, _greenwich_sidereal_time_rad(self.when))
        self.observer = ObserverLocation(
            math.degrees(math.atan2(z, math.hypot(x, y))),
            math.degrees(math.atan2(y, x)), 0,
        )

    def test_quality_is_remapped(self):
        sample = self.tracker._sample_satellite(
            self.sat, self.when.timestamp(), self.observer,
            _geodetic_to_ecef(self.observer), azel_to_xyz(0, 90), {},
        )
        expected = max(0, min(1, (sample.raw_alignment - self.tracker.cos_threshold)
                             / (1 - self.tracker.cos_threshold)))
        self.assertAlmostEqual(sample.quality, expected)
        self.assertEqual(sample.quality, sample.beam_quality)

    def test_segment_invariants_and_stable_sampling(self):
        first = self.tracker.tracked_satellites(self.observer, 0, 90, self.when)
        second = self.tracker.tracked_satellites(self.observer, 0, 90, self.when + timedelta(seconds=0.37))
        a, b = first["satellite_segments"][0], second["satellite_segments"][0]
        self.assertEqual(UUID(a["segment_id"]).version, 4)
        self.assertEqual(a["segment_id"], b["segment_id"])
        self.assertEqual(a["track"], b["track"])
        self.assertLess(a["t_entry"], a["t_exit"])
        self.assertEqual(a["track"][0][0], a["t_entry"])
        self.assertEqual(a["track"][-1][0], a["t_exit"])
        self.assertGreaterEqual(len(a["track"]), 2)
        for left, right in zip(a["track"], a["track"][1:]):
            self.assertGreater(right[0] - left[0], 0)
            self.assertLessEqual(right[0] - left[0], 2)
        for (t, az, el), (qt, quality) in zip(a["track"], a["quality_track"]):
            dot = dot_product(azel_to_xyz(az, el), azel_to_xyz(0, 90))
            self.assertGreater(dot, self.tracker.cos_threshold)
            self.assertEqual(t, qt)
            self.assertAlmostEqual(quality, (dot - self.tracker.cos_threshold)
                                   / (1 - self.tracker.cos_threshold), places=5)

    def test_axes(self):
        self.assertEqual(azel_to_xyz(0, 0), (0, 0, 1))
        self.assertAlmostEqual(azel_to_xyz(90, 0)[0], 1)
        self.assertAlmostEqual(azel_to_xyz(0, 90)[1], 1)

    def test_expired_identity_is_not_reused(self):
        first = self.tracker.tracked_satellites(self.observer, 0, 90, self.when)
        self.tracker._active_segment_windows[self.sat.norad_id] = (0, 1)
        second = self.tracker.tracked_satellites(self.observer, 0, 90, self.when)
        self.assertNotEqual(first["satellite_segments"][0]["segment_id"],
                            second["satellite_segments"][0]["segment_id"])

    def test_catalog_age_uses_orbital_epoch_not_download_time(self):
        self.tracker.last_updated_at = "2099-01-01T00:00:00+00:00"
        self.assertEqual(self.tracker.status()["newest_epoch"], self.sat.epoch.isoformat())

    def test_force_refresh_bypasses_automatic_cooldown(self):
        self.tracker.last_updated_at = datetime.now(timezone.utc).isoformat()
        with patch("backend.app.tracking.tle.read_catalog_source", return_value=TLE) as read, \
             patch.object(self.tracker, "_write_cache") as write:
            self.tracker.refresh()
            read.assert_not_called()
            result = self.tracker.refresh(force=True)
            read.assert_called_once()
            write.assert_called_once_with(TLE)
            self.assertEqual(result["refresh_outcome"], "unchanged")
            self.assertIsNotNone(result["refresh_attempted_at"])

    def test_bad_refresh_preserves_catalog_and_cache(self):
        for reply in ("", "<html>Service unavailable</html>"):
            with patch("backend.app.tracking.tle.read_catalog_source", return_value=reply), \
                 patch.object(self.tracker, "_write_cache") as write:
                result = self.tracker.refresh(force=True)
                self.assertEqual(result["refresh_outcome"], "error")
                self.assertEqual(self.tracker._satellites, [self.sat])
                write.assert_not_called()

    def test_divergent_orbital_states_are_rejected_even_without_sgp4_error(self):
        self.assertTrue(plausible_orbital_state((6900, 0, 0), (0, 7.5, 0)))
        for position, velocity in [
            ((1e12, 0, 0), (0, 7.5, 0)),
            ((6900, 0, 0), (0, 100, 0)),
            ((float("nan"), 0, 0), (0, 7.5, 0)),
            ((6000, 0, 0), (0, 7.5, 0)),
        ]:
            self.assertFalse(plausible_orbital_state(position, velocity))

    def test_jump_between_individually_valid_samples_is_rejected(self):
        a = SimpleNamespace(timestamp=0, vector=azel_to_xyz(0, 60), range_km=600)
        b = SimpleNamespace(timestamp=1, vector=azel_to_xyz(0.5, 60), range_km=601)
        c = SimpleNamespace(timestamp=1, vector=azel_to_xyz(60, 60), range_km=600)
        self.assertTrue(continuous_samples(a, b))
        self.assertFalse(continuous_samples(a, c))

    def test_only_celestrak_unchanged_response_is_treated_as_not_modified(self):
        source = "https://celestrak.org/NORAD/elements/gp.php?GROUP=starlink&FORMAT=tle"
        for body, expected in [
            (b"GP data has not updated since your last successful download", CatalogNotModified),
            (b"Forbidden", HTTPError),
            (b"Rate limit exceeded", HTTPError),
        ]:
            error = HTTPError(source, 403, "Forbidden", {}, io.BytesIO(body))
            with patch("backend.app.tracking.catalog.urlopen", side_effect=error):
                with self.assertRaises(expected):
                    read_catalog_source(source, timeout_s=10.0)

    def test_provider_unchanged_keeps_cache_and_reports_success(self):
        with patch("backend.app.tracking.tle.read_catalog_source", side_effect=CatalogNotModified), \
             patch.object(self.tracker, "_write_cache") as write:
            result = self.tracker.refresh(force=True)
            self.assertEqual(result["refresh_outcome"], "unchanged")
            self.assertIsNone(result["error"])
            self.assertEqual(self.tracker._satellites, [self.sat])
            write.assert_not_called()

    def test_local_catalog_refresh_is_cached_and_restored(self):
        with TemporaryDirectory() as directory:
            source = Path(directory) / "source.tle"
            cache = Path(directory) / "cache" / "catalog.tle"
            source.write_text(TLE, encoding="utf-8")
            self.assertEqual(read_catalog_source(str(source), timeout_s=10.0), TLE)
            tracker = TleTracker(str(source), cache_path=cache)
            self.assertEqual(tracker.refresh(force=True)["refresh_outcome"], "updated")
            self.assertEqual(cache.read_text(encoding="utf-8"), TLE)
            restored = TleTracker(str(source), cache_path=cache)
            self.assertTrue(restored.status()["loaded_from_cache"])
            self.assertEqual(restored.status()["satellite_count"], 1)
            self.assertEqual(restored._satellites[0].norad_id, self.sat.norad_id)


if __name__ == "__main__":
    unittest.main()
