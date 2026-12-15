"""Write an inventory of executed functions containing an instrumented decision."""

import json
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


def position(location):
    return location["line"] or 0, location["column"] or 0


def js_functions(component):
    directory = ROOT / component
    coverage = json.loads((directory / "coverage" / "coverage-final.json").read_text(encoding="utf-8"))
    sources = ([directory / "coverage" / "unit-cases.json"] if component == "backend"
               else sorted((directory / ".unit-case-trace").glob("*.json")))
    cases = {}
    for source in sources:
        for case in json.loads(source.read_text(encoding="utf-8")):
            for path, ids in case["hits"].items():
                for index in ids:
                    cases.setdefault((path, index), set()).add(f'{component}/{case["file"]}::{case["name"]}')
    for filename, file in sorted(coverage.items()):
        assigned = {}
        for branch in file["branchMap"].values():
            where = position(branch["loc"]["start"])
            enclosing = []
            for index, function in file["fnMap"].items():
                start = position(function["loc"]["start"])
                end = position(function["loc"]["end"])
                if start <= where < end:
                    enclosing.append((start, end, index))
            if enclosing:
                # A nested callback owns a decision inside it.
                index = max(enclosing, key=lambda match: (match[0], -match[1][0], -match[1][1]))[2]
                assigned[index] = True
        path = Path(filename).relative_to(directory).as_posix()
        for index in assigned:
            function = file["fnMap"][index]
            line = function["decl"]["start"]["line"]
            yield f"{component}/{path}:{line}", function["name"], file["f"][index] > 0, sorted(cases.get((path, index), ()))


def py_functions():
    directory = ROOT / "worker"
    coverage = json.loads((directory / "coverage" / "coverage.json").read_text(encoding="utf-8"))
    for filename, file in sorted(coverage["files"].items()):
        path = filename.replace(chr(92), "/")
        for name, function in file["functions"].items():
            if name and function["summary"]["num_branches"]:
                contexts = {entry for line in function["executed_lines"]
                            for entry in file["contexts"].get(str(line), ()) if entry}
                yield f"worker/{path}", name, bool(function["executed_lines"]), sorted(contexts)


def main():
    rows = sorted([*js_functions("backend"), *js_functions("frontend"), *py_functions()])
    unexecuted = sum(not hit for _, _, hit, _ in rows)
    unlinked = sum(not cases for _, _, _, cases in rows)
    lines = [
        "# Функции с инструментированными решениями",
        "",
        f"Выполнялись {len(rows) - unexecuted} из {len(rows)} функций, которым инструмент сопоставил ветви.",
        f"У {len(rows) - unlinked} функций зафиксирован конкретный тест-кейс в интервале выполнения теста.",
        "Связи с тестовыми наборами и проверки функций с вычислениями приведены в unit-traceability.md.",
        "",
        "| Исходник | Функция | Выполнение | Пример тест-кейса |",
        "|---|---|---|---|",
    ]
    for path, name, hit, cases in rows:
        example = cases[0].replace("|", "&#124;") if cases else "Вне интервала теста, см. матрицу"
        lines.append(f"| `{path}` | `{name}` | {'да' if hit else 'нет'} | `{example}` |")
    output = ROOT / "coverage" / "unit-functions.md"
    output.parent.mkdir(exist_ok=True)
    output.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"{len(rows) - unexecuted}/{len(rows)} branch-bearing functions executed, {len(rows) - unlinked} linked dynamically")
    return int(bool(unexecuted or unlinked))


if __name__ == "__main__":
    raise SystemExit(main())
