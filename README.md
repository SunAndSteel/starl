# Starlink Monitor

Tableau de bord local pour suivre une antenne Starlink en temps réel : débits, latence, bufferbloat, carte des obstructions et trajectoires des satellites.
Le backend FastAPI diffuse les données par WebSocket vers une interface Vite/WebGL utilisant regl.

## Démarrage local

### Prérequis

- Python 3.10+
- Bun
- Une antenne Starlink accessible sur le réseau local à `192.168.100.1:9200`
- Un accès Internet pour récupérer les données orbitales TLE

Depuis la racine du projet (Linux/macOS) :

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
bun install --cwd frontend
bun --cwd frontend --bun run build
uvicorn server:app --host 127.0.0.1 --port 8000
```

Ouvrir **http://127.0.0.1:8000**. FastAPI sert directement l'interface compilée dans `frontend/dist`. Arrêter le serveur avec `Ctrl+C`.

Si la position de l'antenne n'est pas disponible automatiquement, renseigner la latitude, la longitude et l'altitude de l'observateur dans l'interface pour activer le suivi des satellites.

## Développement

Garder le backend actif et lancer, dans un second terminal :

```bash
bun --cwd frontend --bun run dev
```

Ouvrir l'adresse affichée par Vite, par défaut **http://127.0.0.1:4173**.
Les requêtes API et WebSocket sont transmises au backend sur le port 8000.

## Structure

- `backend/` : API FastAPI
- `frontend/` : interface et rendu WebGL
- `monitor_service.py` et `satellite_tracking.py` : obstructions et suivi orbital.
- `data/` : données locales
- `/docs` : documentation interactive de l'API.
