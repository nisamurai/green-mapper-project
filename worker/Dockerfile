# Dockerfile
FROM python:3.13-slim AS base

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY code code

FROM base AS unit
COPY requirements-test.txt run-unit.sh conftest.py test_*.py ./
RUN pip install --no-cache-dir -r requirements-test.txt && sh run-unit.sh

FROM base AS release
COPY --from=unit /app/coverage/coverage.json /usr/local/share/worker-unit-coverage.json

CMD ["python", "-m", "code.main"]
