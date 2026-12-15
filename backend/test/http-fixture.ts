import "./fixtures/dependencies";
import { spyOn, mock } from "bun:test";
import { auth } from "@/utils/auth";
import { findUser } from "./fixtures/dependencies";

export function withSession(role?: string, userId = "author") {
  findUser.mockResolvedValue(role ? { id: userId, name: "Unit User", role, points: 2 } : undefined);
  return spyOn(auth.api, "getSession").mockImplementation(async () =>
    role ? { user: { id: userId }, session: { id: "session" } } as never : null,
  );
}

export function http(path: string, method = "GET", data?: object, headers?: Record<string, string>) {
  return new Request("http://localhost" + path, {
    method,
    headers: data ? { "content-type": "application/json", ...headers } : headers,
    body: data ? JSON.stringify(data) : undefined,
  });
}

export function updateChain(result: unknown[]) {
  const values = mock();
  const where = mock();
  const returning = mock(async () => result);
  values.mockReturnValue({ where });
  where.mockReturnValue({ returning });
  return { set: values, where, returning };
}
