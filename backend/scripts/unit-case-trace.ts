import { mkdirSync, writeFileSync } from "node:fs";
import { relative } from "node:path";
import { test as bunTest } from "bun:test";

type Callback = (...args: any[]) => unknown;
const cases: { file: string; name: string; hits: Record<string, string[]> }[] = [];

export function tracedTest(file: string): typeof bunTest {
  const source = relative(process.cwd(), file).replaceAll("\\", "/");
  function record(name: string, callback: Callback): Callback {
    return async (...args) => {
      const before = Object.fromEntries(Object.entries(globalThis.__coverage__ ?? {}).map(([path, value]) => [path, { ...value.f }]));
      try {
        return await callback(...args);
      } finally {
        const hits = Object.fromEntries(Object.entries(globalThis.__coverage__ ?? {}).flatMap(([path, value]) => {
          const ids = Object.keys(value.f).filter((id) => value.f[id] > (before[path]?.[id] ?? 0));
          return ids.length ? [[relative(process.cwd(), path).replaceAll("\\", "/"), ids]] : [];
        }));
        cases.push({ file: source, name, hits });
        mkdirSync("coverage", { recursive: true });
        writeFileSync("coverage/unit-cases.json", JSON.stringify(cases));
      }
    };
  }
  const run = (name: string, callback: Callback, options?: number) => bunTest(name, record(name, callback), options);
  return Object.assign(run, {
    each: (rows: readonly unknown[]) => (name: string, callback: Callback, timeout?: number) => {
      let index = 0;
      bunTest.each(rows)(name, (...args) => record(`${name} (вариант ${++index})`, callback)(...args), timeout);
    },
  }) as typeof bunTest;
}
