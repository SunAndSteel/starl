# Starl

Visualize Starlink dish telemetry, obstructions, and satellite tracking in a local web interface.

![Starl](docs/screen.jpeg)

## Getting started

### Prerequisites

- Python 3.10+
- Bun (used in the commands below)
- A Starlink dish accessible on your local network at `192.168.100.1:9200`

### Setup

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
bun install --cwd frontend
bun --cwd frontend --bun run build
uvicorn server:app --host 127.0.0.1 --port 8000
```

Open http://127.0.0.1:8000.
Enter the dish's latitude, longitude, and altitude in the interface to enable satellite tracking.

---

## Development

```bash
bun --cwd frontend --bun run dev
```

## Project structure

- `backend/app/`: FastAPI API, telemetry collection and analysis
- `backend/app/sky/`: monitoring, configuration, projections, and obstructions
- `backend/app/tracking/`: models, geometry, TLE catalog, and passive/orbital tracking
- `backend/app/exports/`: rendering, drawing, and PNG encoding
- `backend/app/storage.py`: JSON persistence
- `frontend/`: user interface and WebGL rendering
- `data/`: TLE satellite data

## TODOs

- [ ] Implement a 'domain package' for shared code, calculations and conventions.
- [ ] Migrate to Fastify.
- [ ] Bundle the whole app in a executable file for release.
