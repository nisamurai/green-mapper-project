import { afterEach, expect, test, mock } from "bun:test";
import { withSession, http, updateChain } from "./http-fixture";
import { findUsers, transaction, findUser } from "./fixtures/dependencies";
import { usersRouter } from "@/routes/users";
import Elysia from "elysia";

afterEach(() => {
  mock.restore();
  transaction.mockReset();
  findUsers.mockReset();
  findUser.mockReset();
});

test("NF_Sec_4 and F_Profile_1: profile needs a session and returns the user's fields", async () => {
  withSession();
  expect((await usersRouter.handle(http("/users/me"))).status).toBe(401);
  withSession("operator");
  const response = await usersRouter.handle(http("/users/me"));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ name: "Unit User", role: "operator", points: 2 });
});

test("F_Role_3: search and pagination are passed to the repository", async () => {
  withSession("superAdmin");
  findUsers.mockResolvedValue([{ id: "target", name: "Example" }]);
  const response = await usersRouter.handle(http("/users/all?searchParam=Example&limit=2&skip=1"));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual([{ id: "target", name: "Example" }]);
  expect(findUsers).toHaveBeenLastCalledWith(expect.objectContaining({ limit: 2, offset: 1, where: expect.anything() }));
  findUsers.mockResolvedValue([]);
  expect(await (await usersRouter.handle(http("/users/all"))).json()).toEqual([]);
  expect(findUsers).toHaveBeenLastCalledWith(expect.objectContaining({ limit: undefined, where: undefined }));
});

test("NF_Sec_7: other roles cannot search or change access", async () => {
  withSession("admin");
  expect((await usersRouter.handle(http("/users/all"))).status).toBe(403);
  expect((await usersRouter.handle(http("/users/target/change_access", "PUT", { role: "operator", matureContent: true }))).status).toBe(403);
  expect(transaction).not.toHaveBeenCalled();
  expect(findUsers).not.toHaveBeenCalled();
});

test.each(["updated", "missing", "error"])("F_Role_4: access update %s", async (mode) => {
  withSession("superAdmin");
  const chain = updateChain([{ id: "target", role: "operator", hasAccessToMatureContent: true }]);
  transaction.mockImplementation(async (run) => {
    if (mode === "error") throw Error("database down");
    return run({ query: { user: { findFirst: async () => mode === "missing" ? undefined : { id: "target" } } },
      update: () => chain });
  });
  const result = await usersRouter.handle(http("/users/target/change_access", "PUT", { role: "operator", matureContent: true }));
  expect(result.status).toBe(mode === "updated" ? 200 : mode === "missing" ? 404 : 500);
  if (mode === "updated") {
    expect(chain.set).toHaveBeenCalledWith({ role: "operator", hasAccessToMatureContent: true });
    expect(await result.json()).toMatchObject({ success: true });
  } else {
    expect(chain.set).not.toHaveBeenCalled();
  }
});

test.each([["false", 404], ["true", 200]])("Swagger DEVELOPMENT=%s", async (value, status) => {
  const original = process.env.DEVELOPMENT;
  try {
    process.env.DEVELOPMENT = value;
    const { swaggerMiddleware } = await import(`../src/middleware/swagger.ts?mode=${value}`);
    const app = new Elysia().use(swaggerMiddleware).get("/health", () => "ok");
    await app.modules;
    expect((await app.handle(http("/swagger/json"))).status).toBe(status);
  } finally {
    if (original === undefined) delete process.env.DEVELOPMENT;
    else process.env.DEVELOPMENT = original;
  }
});
