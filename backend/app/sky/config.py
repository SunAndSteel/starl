from __future__ import annotations

from dataclasses import dataclass
import os
from typing import Optional

from ..config import ROOT_DIR


DEFAULT_TLE_SOURCE = "https://celestrak.org/NORAD/elements/gp.php?GROUP=starlink&FORMAT=tle"


def _env_float(name: str) -> Optional[float]:
    value = os.getenv(name)
    if value in (None, ""):
        return None
    return float(value)


def _env_flag(name: str) -> bool:
    value = os.getenv(name, "")
    return value.strip().lower() not in {"", "0", "false", "no", "off"}


@dataclass
class MonitorConfig:
    poll_interval_s: float = float(os.getenv("STARLINK_POLL_INTERVAL", "1.0"))
    save_interval_s: float = float(os.getenv("STARLINK_SAVE_INTERVAL", "30.0"))
    location_refresh_s: float = float(os.getenv("STARLINK_LOCATION_REFRESH", "60.0"))
    tle_refresh_s: float = float(os.getenv("STARLINK_TLE_REFRESH", "7200.0"))
    tle_compute_interval_s: float = float(os.getenv("STARLINK_TLE_COMPUTE_INTERVAL", "1.0"))
    history_parse_samples: int = int(os.getenv("STARLINK_HISTORY_PARSE_SAMPLES", "8"))
    state_path: str = os.getenv(
        "STARLINK_STATE_PATH",
        str(ROOT_DIR / "data" / "monitor_state.json"),
    )
    tle_source: str = os.getenv("STARLINK_TLE_SOURCE", DEFAULT_TLE_SOURCE)
    observer_latitude: Optional[float] = _env_float("STARLINK_OBSERVER_LAT")
    observer_longitude: Optional[float] = _env_float("STARLINK_OBSERVER_LON")
    observer_altitude_m: float = float(os.getenv("STARLINK_OBSERVER_ALT_M", "0.0"))
