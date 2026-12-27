# Starl

Visualisation des données fournies par l'antenne starlink.

![Starl](screen.jpeg)

## Démarrer le projet

### Prérequis

- Python 3.10+
- Node / Bun
- Une antenne Starlink accessible sur le réseau local à l'adresse `192.168.100.1:9200`

### Commandes

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
bun install --cwd frontend
bun --cwd frontend --bun run build
uvicorn server:app --host 127.0.0.1 --port 8000
```

Ouvrir **http://127.0.0.1:8000**.
Renseigner la latitude, la longitude et l'altitude de l'antenne dans l'interface pour activer le suivi des satellites.

---

## Développement

```bash
bun --cwd frontend --bun run dev
```

## Structure

- `backend/app/` : API FastAPI, collecte et analyse de la télémétrie
- `backend/app/sky/` : moniteur, configuration, projections et obstructions
- `backend/app/tracking/` : modèles, géométrie, catalogue TLE et suivi passif/orbital
- `backend/app/exports/` : rendu, dessin et encodage PNG
- `backend/app/storage.py` : persistance JSON
- `frontend/` : interface et rendu WebGL
- `data/` : données LTE

---
