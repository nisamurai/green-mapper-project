import "@testing-library/jest-dom";
import { afterEach, beforeEach, expect } from "vitest";
import { cleanup } from "@testing-library/react";

beforeEach(() => {
	expect.hasAssertions();
});

afterEach(() => {
	cleanup();
});



