from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from typing import Tuple

from sgp4.api import Satrec


@dataclass
class ObserverLocation:
    latitude: float
    longitude: float
    altitude_m: float = 0.0


@dataclass
class TleSatellite:
    name: str
    norad_id: str
    epoch: datetime
    inclination_deg: float
    raan_deg: float
    eccentricity: float
    arg_perigee_deg: float
    mean_anomaly_deg: float
    mean_motion_rev_per_day: float
    line1: str
    line2: str
    satrec: Satrec = field(repr=False, compare=False)


@dataclass
class SatelliteSample:
    timestamp: float
    azimuth: float
    elevation: float
    range_km: float
    vector: Tuple[float, float, float]
    raw_alignment: float
    quality: float
    beam_quality: float
    inside_fov: bool
