from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import List
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from sgp4.api import Satrec

from .models import TleSatellite


class CatalogNotModified(Exception):
    pass


def read_catalog_source(source: str, timeout_s: float) -> str:
    if source.startswith("http://") or source.startswith("https://"):
        request = Request(
            source,
            headers={
                "User-Agent": "Mozilla/5.0 (compatible; StarlinkMonitor/1.0; +https://celestrak.org/)",
                "Accept": "text/plain, */*",
                "Cache-Control": "no-cache",
            },
        )
        try:
            with urlopen(request, timeout=timeout_s) as response:
                return response.read().decode("utf-8")
        except HTTPError as exc:
            # CelesTrak uses 403 for this specific unchanged-data response.
            # All other authorization/rate-limit failures remain errors.
            body = exc.read(2048).decode("utf-8", errors="replace")
            if exc.code == 403 and body.startswith("GP data has not updated since your last successful"):
                raise CatalogNotModified from exc
            raise

    with open(source, "r", encoding="utf-8") as handle:
        return handle.read()


def parse_catalog(text: str) -> List[TleSatellite]:
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    satellites: List[TleSatellite] = []
    index = 0
    while index < len(lines):
        name = lines[index]
        if name.startswith("1 "):
            line1 = lines[index]
            line2 = lines[index + 1] if index + 1 < len(lines) else ""
            name = line1[2:7].strip()
            index += 2
        else:
            line1 = lines[index + 1] if index + 1 < len(lines) else ""
            line2 = lines[index + 2] if index + 2 < len(lines) else ""
            index += 3

        if not line1.startswith("1 ") or not line2.startswith("2 "):
            continue

        try:
            epoch = _parse_tle_epoch(line1[18:32].strip())
            parts = line2.split()
            satellites.append(
                TleSatellite(
                    name=name.strip(),
                    norad_id=line1[2:7].strip(),
                    epoch=epoch,
                    inclination_deg=float(parts[2]),
                    raan_deg=float(parts[3]),
                    eccentricity=float(f"0.{parts[4]}"),
                    arg_perigee_deg=float(parts[5]),
                    mean_anomaly_deg=float(parts[6]),
                    mean_motion_rev_per_day=float(parts[7]),
                    line1=line1,
                    line2=line2,
                    satrec=Satrec.twoline2rv(line1, line2),
                )
            )
        except (IndexError, ValueError):
            continue
    return satellites


def _parse_tle_epoch(raw_epoch: str) -> datetime:
    year = int(raw_epoch[0:2])
    year += 2000 if year < 57 else 1900
    day_of_year = float(raw_epoch[2:])
    return datetime(year, 1, 1, tzinfo=timezone.utc) + timedelta(days=day_of_year - 1.0)
