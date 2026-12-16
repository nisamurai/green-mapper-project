import "@testing-library/jest-dom";
import { afterEach, beforeEach, expect } from "vitest";
import { cleanup } from "@testing-library/react";
import { mkdirSync, writeFileSync } from "node:fs";
import { relative } from "node:path";

type Counters = Record<string, { f: Record<string, number> }>;
const counters = () => (globalThis as typeof globalThis & { __VITEST_COVERAGE__?: Counters }).__VITEST_COVERAGE__ ?? {};
let before: Record<string, Record<string, number>> = {};
const cases: { file: string; name: string; hits: Record<string, string[]> }[] = [];

beforeEach(() => {
	expect.hasAssertions();
	before = Object.fromEntries(Object.entries(counters()).map(([path, value]) => [path, { ...value.f }]));
});

afterEach(({ task }) => {
	cleanup();
	const hits = Object.fromEntries(Object.entries(counters()).flatMap(([path, value]) => {
		const ids = Object.keys(value.f).filter((id) => value.f[id] > (before[path]?.[id] ?? 0));
		return ids.length ? [[relative(process.cwd(), path).split("\\").join("/"), ids]] : [];
	}));
	if (!Object.keys(hits).length) return;
	const file = relative(process.cwd(), task.file.filepath).split("\\").join("/");
	cases.push({ file, name: task.name, hits });
	mkdirSync(".unit-case-trace", { recursive: true });
	writeFileSync(`.unit-case-trace/${encodeURIComponent(file)}.json`, JSON.stringify(cases));
});



