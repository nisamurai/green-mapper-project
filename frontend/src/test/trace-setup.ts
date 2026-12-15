import { existsSync, readdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";

export default function cleanTrace() {
	const directory = ".unit-case-trace";
	if (!existsSync(directory)) return;
	for (const entry of readdirSync(directory, { withFileTypes: true })) {
		if (entry.isFile() && entry.name.endsWith(".json")) unlinkSync(join(directory, entry.name));
	}
}
