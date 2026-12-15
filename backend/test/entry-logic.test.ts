import { expect, mock, test } from "bun:test";
import { demoPassword, seedDemo } from "../scripts/seed-demo";
import { signInSocialHandler } from "@/utils/social-sign-in";

test.each(["", "a".repeat(7), "a".repeat(31), undefined])("demo password rejects %s", (password) => {
  expect(() => demoPassword(password)).toThrow("8-30");
});

test.each([8, 30])("demo password accepts %i characters", (length) => {
  expect(demoPassword("a".repeat(length))).toBe("a".repeat(length));
});

function database(mode = "normal") {
  let account = 0;
  return {
    end: mock(async () => {}),
    query: mock(async (sql: string) => {
      if (sql.includes("ORDER BY type_id")) return { rows: mode === "no types" ? [] : [{ type_id: 3 }] };
      if (sql.startsWith("SELECT id")) return { rows: account++ % 2 === 0 && mode === "new" ? [] : [{ id: "demo" }] };
      if (sql.startsWith("SELECT issue_id")) return { rows: mode === "existing" ? [{ issue_id: 1 }] : [] };
      if (sql.startsWith("SELECT status_id")) return { rows: [{ status_id: 2 }] };
      return { rows: [] };
    }),
  };
}

test.each(["new", "existing"])("demo seed handles %s records and closes the pool", async (mode) => {
  const db = database(mode);
  const http = mock(async (url: string) => url.endsWith("/reports")
    ? Response.json({ issueId: 7 }, { status: 201 })
    : new Response(null, { headers: { "Set-Cookie": "unit=session; Path=/" } }));
  await seedDemo(db as never, "http://local.invalid", "unitpass", http as never);
  expect(http.mock.calls.filter(([url]) => url.endsWith("/reports"))).toHaveLength(mode === "new" ? 10 : 0);
  expect(http.mock.calls[0][0]).toEndWith(mode === "new" ? "/sign-up/email" : "/sign-in/email");
  expect(db.end).toHaveBeenCalledTimes(1);
});

test.each(["no types", "bad auth", "no cookie", "bad create"])("demo seed reports %s and closes its pool", async (mode) => {
  const db = database(mode);
  const http = mock(async (url: string) => mode === "bad auth" ? new Response(null, { status: 400 })
    : url.endsWith("/reports") ? new Response(null, { status: 400 })
    : new Response(null, { headers: mode === "no cookie" ? {} : { "Set-Cookie": "unit=session" } }));
  const messages = { "no types": "Apply migrations", "bad auth": "Demo account", "no cookie": "Demo session", "bad create": "Demo issue" };
  await expect(seedDemo(db as never, "http://local.invalid", "unitpass", http as never)).rejects.toThrow(messages[mode as keyof typeof messages]);
  expect(db.end).toHaveBeenCalledTimes(1);
});

test.each(["", "?provider=other"])("F_Login_3 rejects an unsupported OAuth request %s", async (query) => {
  const response = await signInSocialHandler({ request: new Request("http://local.invalid/oauth" + query) });
  expect(response.status).toBe(400);
  expect((await response.json()).error).toBe(query ? "Unsupported provider" : "Missing provider");
});

test.each(["query", "form", "json", "object"])("F_Login_3 forwards provider and callback from %s", async (source) => {
  const { spyOn } = await import("bun:test");
  const transport = spyOn(globalThis, "fetch").mockResolvedValue(
    Response.json({ redirect: true, url: "https://login.invalid/" }, { headers: { "Set-Cookie": "unit=state" } }),
  );
  try {
    const body = source === "form" ? "provider=yandex&redirectUrl=%2Fapp" : source === "json" ? '{"data":{"providerId":"yandex","redirect_uri":"/app"}}' : undefined;
    const request = new Request("http://local.invalid/oauth" + (source === "query" ? "?providerId=yandex&callbackURL=%2Fapp" : ""), body ? { method: "POST", body } : {});
    const result = await signInSocialHandler({ request, body: source === "object" ? { provider: "yandex", callbackURL: "/app" } : undefined,
      headers: { origin: "http://local.invalid", referer: "http://local.invalid/start", cookie: "unit=1" } });
    expect(result.status).toBe(302);
    expect(result.headers.get("location")).toBe("https://login.invalid/");
    expect(result.headers.get("set-cookie")).toBe("unit=state");
    expect(JSON.parse(String(transport.mock.calls[0][1]?.body))).toEqual({ providerId: "yandex", callbackURL: "/app" });
  } finally { transport.mockRestore(); }
});

test.each([false, true])("F_Login_3 preserves internal rejection or handles network failure (%s)", async (network) => {
  const { spyOn } = await import("bun:test");
  const transport = spyOn(globalThis, "fetch");
  if (network) transport.mockRejectedValue(new Error("unit unavailable"));
  else transport.mockResolvedValue(new Response("denied", { status: 422 }));
  try {
    const result = await signInSocialHandler({ request: new Request("http://local.invalid/oauth?provider=yandex") });
    expect(result.status).toBe(network ? 500 : 422);
    expect(await result.text()).toContain(network ? "unit unavailable" : "denied");
  } finally { transport.mockRestore(); }
});
