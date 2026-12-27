from datetime import datetime, timezone
from pathlib import Path
import os
import struct
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
import zlib

from backend.app.config import ROOT_DIR
from backend.app.sky.config import MonitorConfig
from backend.app.sky.monitor import MonitorService
from backend.app.sky.projection import grid_to_sky, sky_to_grid
from backend.app.storage import PersistentStore
from backend.app.tracking.tle import DEFAULT_TLE_CACHE_PATH, TleTracker


class SkyMonitorTests(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.directory = Path(directory.name)
        self.config = MonitorConfig(
            state_path=str(self.directory / "monitor.json"),
            observer_latitude=None,
            observer_longitude=None,
        )
        self.tracker_patch = patch(
            "backend.app.sky.monitor.TleTracker",
            side_effect=lambda source: TleTracker(source, cache_path=self.directory / "catalog.tle"),
        )
        self.tracker_patch.start()
        self.addCleanup(self.tracker_patch.stop)
        self.monitor = MonitorService(self.config)

    def test_data_paths_still_point_to_repository_data(self):
        self.assertEqual(DEFAULT_TLE_CACHE_PATH, ROOT_DIR / "data" / "starlink_catalog.tle")
        self.assertEqual(
            MonitorConfig().state_path,
            os.getenv("STARLINK_STATE_PATH", str(ROOT_DIR / "data" / "monitor_state.json")),
        )

    def test_missing_state_starts_with_empty_snapshot(self):
        snapshot = self.monitor.state_snapshot()
        self.assertFalse(snapshot["ready"])
        self.assertEqual(snapshot["dimensions"], {"width": 0, "height": 0})
        self.assertEqual(snapshot["live_satellites"], [])

    def test_grid_observer_and_passive_tracks_survive_save_restore(self):
        grid = [[0.2] * 8 for _ in range(8)]
        self.monitor._apply_grid(grid, None)
        self.monitor.passive_tracker.process_sample(
            20.0, 0.0, 20_000_000.0, 0.0, 45.0, 60.0,
            datetime.now(timezone.utc),
        )
        self.monitor.set_observer(50.85, 4.35, 100.0)
        restored = MonitorService(self.config)
        snapshot = restored.state_snapshot()
        self.assertTrue(snapshot["ready"])
        self.assertEqual(restored.accum_map, self.monitor.accum_map)
        self.assertEqual(restored.count_map, self.monitor.count_map)
        self.assertEqual(snapshot["layers"]["average"], grid)
        self.assertEqual(snapshot["observer"]["latitude"], 50.85)
        self.assertEqual(snapshot["passive_tracking"]["total_events"], 1)
        self.assertEqual(restored.passive_tracker.track_map, self.monitor.passive_tracker.track_map)
        self.assertFalse(Path(self.config.state_path + ".tmp").exists())

    def test_snapshots_do_not_expose_internal_grid(self):
        self.monitor._apply_grid([[0.5] * 4 for _ in range(4)], None)
        snapshot = self.monitor.state_snapshot()
        snapshot["layers"]["average"][0][0] = 100.0
        self.assertEqual(self.monitor.average_map[0][0], 0.5)

    def test_all_export_layers_produce_valid_nonblank_png(self):
        self.monitor._apply_grid([[0.2, 0.8] for _ in range(2)], None)
        for layer in ("current", "average", "mask", "tracks"):
            with self.subTest(layer=layer):
                image = self.monitor.export_png(layer_name=layer, size=64)
                self.assertEqual(image[:8], b"\x89PNG\r\n\x1a\n")
                self.assertEqual(struct.unpack("!II", image[16:24]), (64, 64))
                offset = 8
                compressed = bytearray()
                while offset < len(image):
                    length = struct.unpack("!I", image[offset:offset + 4])[0]
                    kind = image[offset + 4:offset + 8]
                    payload = image[offset + 8:offset + 8 + length]
                    if kind == b"IDAT":
                        compressed.extend(payload)
                    offset += length + 12
                pixels = zlib.decompress(compressed)
                self.assertEqual(len(pixels), 64 * (64 * 3 + 1))
                self.assertGreater(len(set(pixels)), 4)

    def test_projection_round_trip(self):
        projection = {"center_x": 5.5, "center_y": 5.5, "radius": 5.0}
        for x, y in ((5, 5), (5, 2), (7, 5), (4, 7)):
            azimuth, elevation = grid_to_sky(x, y, 12, 12, projection)
            self.assertEqual(sky_to_grid(azimuth, elevation, 12, 12, projection), (x, y))

    def test_persistent_store_creates_parent_and_replaces_state(self):
        store = PersistentStore(str(self.directory / "nested" / "state.json"))
        self.assertEqual(store.load(), {})
        store.save({"value": 1})
        store.save({"value": 2})
        self.assertEqual(store.load(), {"value": 2})


if __name__ == "__main__":
    unittest.main()
