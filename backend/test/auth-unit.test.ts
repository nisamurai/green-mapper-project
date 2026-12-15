import "./fixtures/dependencies";
import { verification } from "./fixtures/dependencies";
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { createHmac } from "node:crypto";
import { auth, handleAuthRequest } from "@/utils/auth";
import { resetOtpSendReservations, tryReserveOtpSend } from "@/utils/otp-cooldown";

const secret = "unit-tests-only-secret";
const previousSecret = process.env.BETTER_AUTH_SECRET;
let handler: ReturnType<typeof spyOn>;

beforeEach(() => {
  process.env.BETTER_AUTH_SECRET = secret;
  verification.mockReset();
  resetOtpSendReservations();
  handler = spyOn(auth, "handler").mockImplementation(async () => new Response(null, { status: 204 }));
});

afterEach(() => {
  handler.mockRestore();
  if (previousSecret === undefined) delete process.env.BETTER_AUTH_SECRET;
  else process.env.BETTER_AUTH_SECRET = previousSecret;
});

function request(cookie?: string, method = "POST", path = "/auth/two-factor/send-otp") {
  return new Request("http://localhost" + path, { method, headers: cookie ? { cookie } : {} });
}

test.each([[59_999, false], [60_000, true], [60_001, true]])("F_Login_9: repeat at %i ms", (delay, allowed) => {
  expect(tryReserveOtpSend("first", 1_000)).toEqual({ ok: true });
  expect(tryReserveOtpSend("other", 1_001)).toEqual({ ok: true });
  expect(tryReserveOtpSend("first", 1_000 + delay)).toEqual(allowed ? { ok: true } : { ok: false, retryAfterSeconds: 1 });
});

test("non-OTP requests and OTP without its cookie are forwarded", async () => {
  for (const input of [request(), request("swag.two_factor=x", "GET"), request("swag.two_factor=x", "POST", "/auth/login")]) {
    expect((await handleAuthRequest(input)).status).toBe(204);
  }
  expect(verification).not.toHaveBeenCalled();
  expect(handler).toHaveBeenCalledTimes(3);
});

test("secure and ordinary signed cookies use the same verified user's cooldown", async () => {
  verification.mockResolvedValue({ value: "unit-user" });
  const sign = (id: string) => encodeURIComponent(id + "." + createHmac("sha256", secret).update(id).digest("base64"));
  const initial = request("session=value; __Secure-swag.two_factor=" + sign("key=1"));
  expect((await handleAuthRequest(initial)).status).toBe(204);
  expect((await handleAuthRequest(initial)).status).toBe(204);
  const retry = await handleAuthRequest(request("swag.two_factor=" + sign("key=2")));
  expect(retry.status).toBe(429);
  expect(await retry.json()).toMatchObject({ retryAfterSeconds: expect.any(Number) });
  expect(verification).toHaveBeenCalledTimes(2);
  expect(handler).toHaveBeenCalledTimes(2);
});

test.each(["no-signature", "%malformed.token", "short.bad", "value." + "a".repeat(44)])("unverified cookie %s gets its own reservation", async (cookie) => {
  expect((await handleAuthRequest(request("swag.two_factor=" + cookie))).status).toBe(204);
  expect((await handleAuthRequest(request("swag.two_factor=" + cookie))).status).toBe(429);
  expect(verification).not.toHaveBeenCalled();
});

test("without a secret the same raw cookie is still rate limited", async () => {
  delete process.env.BETTER_AUTH_SECRET;
  expect((await handleAuthRequest(request("swag.two_factor=token"))).status).toBe(204);
  expect((await handleAuthRequest(request("swag.two_factor=token"))).status).toBe(429);
  expect(verification).not.toHaveBeenCalled();
});

test("auth configuration sets password and request bounds", () => {
  expect(auth.options.rateLimit).toMatchObject({ enabled: true, max: 5, window: 10 });
  expect(auth.options.emailAndPassword).toMatchObject({ minPasswordLength: 8, maxPasswordLength: 30 });
});

test("registration hook accepts Latin names only on registration", async () => {
  const before = auth.options.databaseHooks!.user!.create!.before!;
  const signup = { path: "/sign-up/email" } as Parameters<typeof before>[1];
  expect(await before({ name: "Ab" } as Parameters<typeof before>[0], signup)).toEqual({ data: { name: "Ab" } });
  await expect(before({ name: "Ю" } as Parameters<typeof before>[0], signup)).rejects.toMatchObject({ status: "BAD_REQUEST" });
  expect(await before({ name: "Ю" } as Parameters<typeof before>[0], null)).toEqual({ data: { name: "Ю" } });
});

test.each([
  [{ id: "y", default_email: "unit@example.invalid", is_email_confirmed: true, real_name: "Unit" }, "y", "unit@example.invalid"],
  [{ uid: "u", email: "other@example.invalid", email_verified: true, login: "unit" }, "u", "other@example.invalid"],
  [{ domain_user_id: "d", display_name: "Alias" }, "d", null],
  [{ sub: "subject" }, "subject", null],
] as const)("F_Login_3: maps user information from the OAuth provider", async (body, id, email) => {
  const provider = (await auth.$context).socialProviders.find((item) => item.id === "yandex")!;
  const transport = spyOn(globalThis, "fetch").mockResolvedValue(Response.json(body));
  try {
    const result = await provider.getUserInfo({ accessToken: "fixture-token" });
    expect(result?.user).toMatchObject({ id, email });
    expect(transport).toHaveBeenCalledWith(
      "https://login.yandex.ru/info?format=json",
      expect.objectContaining({ headers: { Authorization: "OAuth fixture-token" } }),
    );
  } finally { transport.mockRestore(); }
});

test.each(["http", "network"])("OAuth user profile is unavailable after a %s error", async (mode) => {
  const provider = (await auth.$context).socialProviders.find((item) => item.id === "yandex")!;
  const transport = spyOn(globalThis, "fetch");
  if (mode === "http") transport.mockResolvedValue(new Response(null, { status: 503 }));
  else transport.mockRejectedValue(Error("simulated network error"));
  try {
    expect(await provider.getUserInfo({ accessToken: "fixture-token" })).toBeNull();
  } finally { transport.mockRestore(); }
});
