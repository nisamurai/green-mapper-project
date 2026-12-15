# Dockerfile
FROM python:3.13-slim AS base

WORKDIR /app

RUN sed -i 's|http://deb.debian.org|https://deb.debian.org|g' /etc/apt/sources.list.d/debian.sources && apt-get update && apt-get install -y curl && rm -rf /var/lib/apt/lists/*
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY code code

FROM base AS unit
COPY requirements-test.txt run-unit.sh test_*.py ./
RUN pip install --no-cache-dir -r requirements-test.txt && sh run-unit.sh

FROM base AS release
COPY --from=unit /app/coverage/coverage.json /usr/local/share/worker-unit-coverage.json

CMD ["python", "-m", "code.main"]
