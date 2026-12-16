#!/bin/sh
set -eu
mkdir -p coverage
PYTEST_DISABLE_PLUGIN_AUTOLOAD=1 python -m coverage run --branch --source=code -m pytest -p no:debugging --junitxml=coverage/junit.xml
python -m coverage lcov -o coverage/lcov.info
python -m coverage json --show-contexts -o coverage/coverage.json
python -m coverage html -d coverage/html
