#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
(cd backend && bun install --frozen-lockfile && bun run build)
(cd frontend && bun install --frozen-lockfile && bun run build)
(cd worker && python -m pip install -r requirements.txt -r requirements-test.txt && sh run-unit.sh && python -m compileall -q code)
python scripts/unit-summary.py
python scripts/unit-functions.py
