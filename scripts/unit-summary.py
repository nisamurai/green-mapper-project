"""Aggregate branch counts and test outcomes from the three unit build reports."""

import argparse
import json
from pathlib import Path
import xml.etree.ElementTree as ET


ROOT = Path(__file__).resolve().parents[1]
COMPONENTS = ("backend", "frontend", "worker")


def count_branches(path):
    branches = []
    hits = []
    for line in path.read_text(encoding="utf-8").splitlines():
        if line.startswith("BRF:"):
            branches.append(int(line[4:]))
        if line.startswith("BRH:"):
            hits.append(int(line[4:]))
    if not branches or len(branches) != len(hits):
        raise ValueError(f"{path}: incomplete LCOV branch report")
    total = sum(branches)
    covered = sum(hits)
    if not 0 <= covered <= total or total == 0:
        raise ValueError(f"{path}: invalid branch counts")
    return covered, total


def count_tests(path, verify_bun_assertions):
    cases = ET.parse(path).findall(".//testcase")
    if not cases:
        raise ValueError(f"{path}: no test cases")
    failures = sum(case.find("failure") is not None or case.find("error") is not None for case in cases)
    skipped = sum(case.find("skipped") is not None for case in cases)
    no_assertions = [
        case.attrib["name"]
        for case in cases
        if verify_bun_assertions and int(case.get("assertions", "0")) == 0
    ]
    return {"tests": len(cases), "failures": failures, "skipped": skipped, "no_assertions": no_assertions}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--minimum", type=int, default=81)
    parser.add_argument("--report-only", action="store_true")
    args = parser.parse_args()
    reports = {}
    covered = total = 0
    invalid_suite = False
    for component in COMPONENTS:
        directory = ROOT / component / "coverage"
        component_covered, component_total = count_branches(directory / "lcov.info")
        suite = count_tests(directory / "junit.xml", component == "backend")
        reports[component] = {
            "branches_covered": component_covered,
            "branches_total": component_total,
            "branch_percent": round(100 * component_covered / component_total, 4),
            **suite,
        }
        invalid_suite |= bool(suite["failures"] or suite["skipped"] or suite["no_assertions"])
        covered += component_covered
        total += component_total
    threshold_met = 100 * covered >= args.minimum * total
    output = {"branches_covered": covered, "branches_total": total, "branch_percent": round(100 * covered / total, 4),
              "minimum": args.minimum, "threshold_met": threshold_met, "components": reports}
    destination = ROOT / "coverage" / "unit-summary.json"
    destination.parent.mkdir(exist_ok=True)
    data = json.dumps(output, indent=2, ensure_ascii=False)
    destination.write_text(data + "\n", encoding="utf-8")
    print(data)
    return int(invalid_suite or (not args.report_only and not threshold_met))


if __name__ == "__main__":
    raise SystemExit(main())
