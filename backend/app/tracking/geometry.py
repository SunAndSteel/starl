from __future__ import annotations

from datetime import datetime, timezone
import math
from typing import Tuple

from .models import ObserverLocation


EARTH_RADIUS_KM = 6378.137
EARTH_FLATTENING = 1.0 / 298.257223563
EARTH_E2 = EARTH_FLATTENING * (2.0 - EARTH_FLATTENING)


# Sanity envelope for this Starlink-only catalogue, not an accuracy guarantee for
# old TLEs. SGP4 can return code 0 with divergent states far from the TLE epoch.
MAX_STARLINK_RADIUS_KM = EARTH_RADIUS_KM + 5000.0
MAX_ORBITAL_SPEED_KM_S = 12.0
MAX_TOPOCENTRIC_SPEED_KM_S = 15.0


def clamp(value: float, minimum: float, maximum: float) -> float:
    return max(minimum, min(maximum, value))


def normalize_vector(vector: Tuple[float, float, float]) -> Tuple[float, float, float]:
    x, y, z = vector
    length = math.sqrt(x * x + y * y + z * z)
    if length <= 0.0:
        return 0.0, 0.0, 1.0
    return x / length, y / length, z / length


def dot_product(a: Tuple[float, float, float], b: Tuple[float, float, float]) -> float:
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def plausible_orbital_state(position, velocity) -> bool:
    return (
        all(math.isfinite(value) for value in (*position, *velocity))
        and EARTH_RADIUS_KM < math.hypot(*position) < MAX_STARLINK_RADIUS_KM
        and 0.0 < math.hypot(*velocity) < MAX_ORBITAL_SPEED_KM_S
    )


def continuous_samples(left, right) -> bool:
    dt = right.timestamp - left.timestamp
    if not 0.0 < dt <= 2.000001:
        return False
    # A range-scaled chord bounds actual relative motion without azimuth wrap or
    # an inverse cosine. Reject discontinuities rather than animating across them.
    displacement = math.hypot(*(
        right.vector[i] * right.range_km - left.vector[i] * left.range_km
        for i in range(3)
    ))
    return displacement <= MAX_TOPOCENTRIC_SPEED_KM_S * dt


def azel_to_xyz(azimuth_deg: float, elevation_deg: float) -> Tuple[float, float, float]:
    azimuth = math.radians(azimuth_deg)
    elevation = math.radians(elevation_deg)
    return normalize_vector(
        (
            math.cos(elevation) * math.sin(azimuth),
            math.sin(elevation),
            math.cos(elevation) * math.cos(azimuth),
        )
    )


def angular_distance_deg(azimuth_a: float, elevation_a: float, azimuth_b: float, elevation_b: float) -> float:
    vec_a = azel_to_xyz(azimuth_a, elevation_a)
    vec_b = azel_to_xyz(azimuth_b, elevation_b)
    dot = clamp(dot_product(vec_a, vec_b), -1.0, 1.0)
    return math.degrees(math.acos(dot))


def shortest_angular_delta_deg(start_deg: float, end_deg: float) -> float:
    delta = (end_deg - start_deg + 180.0) % 360.0 - 180.0
    return 180.0 if delta == -180.0 else delta


def _julian_date(when: datetime) -> float:
    utc = when.astimezone(timezone.utc)
    year = utc.year
    month = utc.month
    day = utc.day + (
        utc.hour
        + (utc.minute + (utc.second + utc.microsecond / 1_000_000.0) / 60.0) / 60.0
    ) / 24.0

    if month <= 2:
        year -= 1
        month += 12

    a = year // 100
    b = 2 - a + a // 4
    return (
        math.floor(365.25 * (year + 4716))
        + math.floor(30.6001 * (month + 1))
        + day
        + b
        - 1524.5
    )


def _greenwich_sidereal_time_rad(when: datetime) -> float:
    jd = _julian_date(when)
    centuries = (jd - 2451545.0) / 36525.0
    theta_deg = (
        280.46061837
        + 360.98564736629 * (jd - 2451545.0)
        + 0.000387933 * (centuries ** 2)
        - (centuries ** 3) / 38710000.0
    )
    return math.radians(theta_deg % 360.0)


def _teme_to_ecef(position_teme: Tuple[float, float, float], gst_rad: float) -> Tuple[float, float, float]:
    x_eci, y_eci, z_eci = position_teme
    cos_gst = math.cos(gst_rad)
    sin_gst = math.sin(gst_rad)
    return (
        cos_gst * x_eci + sin_gst * y_eci,
        -sin_gst * x_eci + cos_gst * y_eci,
        z_eci,
    )


def _geodetic_to_ecef(observer: ObserverLocation) -> Tuple[float, float, float]:
    latitude = math.radians(observer.latitude)
    longitude = math.radians(observer.longitude)
    altitude_km = observer.altitude_m / 1000.0

    sin_lat = math.sin(latitude)
    cos_lat = math.cos(latitude)
    sin_lon = math.sin(longitude)
    cos_lon = math.cos(longitude)

    prime_vertical = EARTH_RADIUS_KM / math.sqrt(1.0 - EARTH_E2 * sin_lat * sin_lat)

    x = (prime_vertical + altitude_km) * cos_lat * cos_lon
    y = (prime_vertical + altitude_km) * cos_lat * sin_lon
    z = (prime_vertical * (1.0 - EARTH_E2) + altitude_km) * sin_lat
    return x, y, z


def _az_el_range(
    sat_ecef: Tuple[float, float, float],
    observer_ecef: Tuple[float, float, float],
    observer: ObserverLocation,
) -> Tuple[float, float, float]:
    dx = sat_ecef[0] - observer_ecef[0]
    dy = sat_ecef[1] - observer_ecef[1]
    dz = sat_ecef[2] - observer_ecef[2]

    latitude = math.radians(observer.latitude)
    longitude = math.radians(observer.longitude)

    sin_lat = math.sin(latitude)
    cos_lat = math.cos(latitude)
    sin_lon = math.sin(longitude)
    cos_lon = math.cos(longitude)

    east = -sin_lon * dx + cos_lon * dy
    north = -sin_lat * cos_lon * dx - sin_lat * sin_lon * dy + cos_lat * dz
    up = cos_lat * cos_lon * dx + cos_lat * sin_lon * dy + sin_lat * dz

    horizontal = math.hypot(east, north)
    azimuth = math.degrees(math.atan2(east, north)) % 360.0
    elevation = math.degrees(math.atan2(up, horizontal))
    range_km = math.sqrt(dx * dx + dy * dy + dz * dz)
    return azimuth, elevation, range_km
