import unittest
from unittest.mock import patch

from backend.app.config import Settings
from backend.app.ingestion import StarlinkCollector


class GrpcIntegrationTests(unittest.TestCase):
    def test_collector_accepts_new_and_future_status_groups(self):
        collector = StarlinkCollector(Settings())
        for extra in [({},), ({}, {})]:
            with self.subTest(extra_groups=len(extra)), patch(
                "starlink_grpc.status_data",
                return_value=({"state": "CONNECTED", "signal_quality": 0.8}, {}, {"alert_test": False}, *extra),
            ), patch("starlink_grpc.history_bulk_data", return_value=({"samples": 0}, {})):
                batch = collector.poll()
                self.assertIsNone(batch.error)
                self.assertEqual(batch.status["signal_quality"], 0.8)
                self.assertEqual(batch.alerts, {"alert_test": False})
        collector.close()
