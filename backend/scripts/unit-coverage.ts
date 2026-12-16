import { readdirSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { createInstrumenter } from "istanbul-lib-instrument";
import { plugin } from "bun";
import { afterAll } from "bun:test";

const source = resolve("src");
const excluded = new Set(["index.ts", "db/db.ts", "issues/ports.ts"]);
const modules = new Map<string, string>();
const coverage = (globalThis.__coverage__ ??= {});

function instrument(path: string) {
  const instrumenter = createInstrumenter({ esModules: true, parserPlugins: ["typescript"], compact: false });
  modules.set(path, instrumenter.instrumentSync(readFileSync(path, "utf8"), path));
  coverage[path] = instrumenter.lastFileCoverage();
}

function register(directory: string) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      register(path);
    } else if (entry.name.endsWith(".ts")) {
      const file = relative(source, path).replaceAll("\\", "/");
      if (excluded.has(file)) continue;
      instrument(path);
    }
  }
}

register(source);
instrument(resolve("scripts/seed-demo.ts"));
plugin({
  name: "unit branch coverage",
  setup(build) {
    build.onLoad({ filter: /[\\/]test[\\/][^\\/]+\.test\.ts$/ }, ({ path }) => {
      const raw = readFileSync(path, "utf8");
      const contents = raw.replace(/import \{ ([^{}\n]+) \} from "bun:test";/, (line, names: string) => {
        const imports = names.split(", ").filter((name) => name !== "test");
        if (imports.length === names.split(", ").length) return line;
        return `import { ${imports.join(", ")} } from "bun:test";\nimport { tracedTest } from "../scripts/unit-case-trace";\nconst test = tracedTest(import.meta.path);`;
      });
      return { contents, loader: "ts" };
    });
    build.onLoad({ filter: /[\\/](?:src[\\/].*|scripts[\\/]seed-demo)\.ts$/ }, ({ path }) => {
      const sourcePath = path.split("?")[0];
      const contents = modules.get(sourcePath);
      return { contents: contents ?? readFileSync(sourcePath, "utf8"), loader: "ts" };
    });
  },
});

afterAll(() => {
  mkdirSync("coverage", { recursive: true });
  const records = Object.entries(globalThis.__coverage__).map(([path, file]) => {
    const branches = Object.entries(file.b).flatMap(([block, counts]) =>
      counts.map((hits, index) => {
        const branch = file.branchMap[block];
        const line = branch.locations[index].start.line ?? branch.loc.start.line;
        return { line, block, index, hits };
      }),
    );
    return [
      "TN:",
      `SF:${relative(process.cwd(), path).replaceAll("\\", "/")}`,
      ...branches.map(({ line, block, index, hits }) => `BRDA:${line},${block},${index},${hits}`),
      `BRF:${branches.length}`,
      `BRH:${branches.filter(({ hits }) => hits > 0).length}`,
      "end_of_record",
    ].join("\n");
  });
  writeFileSync("coverage/lcov.info", records.join("\n") + "\n");
  writeFileSync("coverage/coverage-final.json", JSON.stringify(globalThis.__coverage__, null, 2));
});
