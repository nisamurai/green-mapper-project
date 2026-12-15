import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { reportsRouter } from "@/routes/reports";
import { issueService } from "@/issues/adapters";
import { STATUS } from "@/issues/issue-rules";
import { findUser, select, transaction } from "./fixtures/dependencies";
import { http, updateChain, withSession } from "./http-fixture";
import { PgDialect } from "drizzle-orm/pg-core";

function rowsFor(result: unknown[]) {
  const builder = {
    from: mock(), leftJoin: mock(), orderBy: mock(), where: mock(), limit: mock(), offset: mock(),
    then: (accept: (value: unknown[]) => unknown) => Promise.resolve(result).then(accept),
  };
  for (const step of [builder.from, builder.leftJoin, builder.orderBy, builder.where, builder.limit, builder.offset]) {
    step.mockReturnValue(builder);
  }
  select.mockReturnValue(builder);
  return builder;
}

afterEach(() => {
  mock.restore();
  select.mockReset();
  transaction.mockReset();
  findUser.mockReset();
});

test.each([
  ["/reports/", null, null],
  ["/reports/?limit=20&skip=20", 20, 20],
  ["/reports/?latitude=60&longitude=30&distance=111&limit=1000", 1000, 0],
  ["/reports/?longitude=179&distance=333&limit=1000", 1000, 0],
  ["/reports/?longitude=-179&distance=333&limit=1000", 1000, 0],
] as const)("F_Map_2–3/F_List_3: list %s", async (path, limit, offset) => {
  withSession();
  const builder = rowsFor([{ issueId: 7 }]);
  const response = await reportsRouter.handle(http(path));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual([{ issueId: 7 }]);
  if (limit === null) {
    expect(builder.limit).not.toHaveBeenCalled();
  } else {
    expect(builder.limit).toHaveBeenCalledWith(limit);
    expect(builder.offset).toHaveBeenCalledWith(offset);
  }
  const [filter] = builder.where.mock.calls[0];
  const query = new PgDialect().sqlToQuery(filter);
  expect(query.params).toContain(STATUS.VALIDATION);
  if (path.includes("latitude=60")) expect(query.params).toContain("59");
});

test.each([[false, STATUS.PROCESSING, true, 404], [true, STATUS.PROCESSING, true, 200],
  [false, STATUS.VALIDATION, false, 404], [false, STATUS.PROCESSING, false, 200],
] as const)("F_View_1–6: card visibility author=%s, status=%s, mature=%s", async (own, statusId, matureContent, status) => {
  withSession(own ? "user" : undefined);
  const card = { issueId: 7, userId: "author", statusId, matureContent };
  rowsFor([card]);
  const response = await reportsRouter.handle(http("/reports/7"));
  expect(response.status).toBe(status);
  if (status === 200) expect(await response.json()).toEqual(card);
});

test("unknown card returns 404", async () => {
  withSession();
  rowsFor([]);
  expect((await reportsRouter.handle(http("/reports/7"))).status).toBe(404);
});

test("F_Map_2: zero coordinates still constrain the visible region", async () => {
  withSession();
  const builder = rowsFor([]);
  expect((await reportsRouter.handle(http("/reports/?latitude=0&longitude=0&distance=111&limit=1000"))).status).toBe(200);
  const query = new PgDialect().sqlToQuery(builder.where.mock.calls[0][0]);
  expect(query.params.filter((value) => value === "-1" || value === "1")).toHaveLength(4);
});

const form = { latitude: "0", longitude: "0", typeId: 1, shortDescription: "Tree", address: "Street" };
test("F_Issue_4/12 and NF_Sec_4: creation validates, authenticates and forwards valid input", async () => {
  const create = spyOn(issueService, "createReport").mockResolvedValue({ ok: true, status: 201, data: { issueId: 7 } });
  withSession();
  expect((await reportsRouter.handle(http("/reports/", "POST", form))).status).toBe(401);
  withSession("user");
  expect((await reportsRouter.handle(http("/reports/", "POST", { ...form, address: "" }))).status).toBe(422);
  expect(create).not.toHaveBeenCalled();
  const success = await reportsRouter.handle(http("/reports/", "POST", form));
  expect(success.status).toBe(201);
  expect(await success.json()).toEqual({ issueId: 7 });
  expect(create).toHaveBeenCalledWith({ ...form, userId: "author", detailedDescription: undefined, files: undefined });
  create.mockResolvedValue({ ok: false, status: 400, error: "bad type" });
  const denied = await reportsRouter.handle(http("/reports/", "POST", form));
  expect(denied.status).toBe(400);
  expect(await denied.json()).toEqual({ error: "bad type" });
});

test("status and deletion translate service decisions into responses", async () => {
  withSession("operator");
  const change = spyOn(issueService, "changeStatus").mockResolvedValue({ ok: true, status: 200, data: { issueId: 7, statusId: 3 } });
  const remove = spyOn(issueService, "deleteIssue").mockResolvedValue({ ok: true, status: 200, data: { issueId: 7 } });
  const statusRequest = () => http("/reports/7/status", "PUT", { statusId: 3 });
  expect(await (await reportsRouter.handle(statusRequest())).json()).toEqual({ success: true, issue: { issueId: 7, statusId: 3 } });
  expect(change).toHaveBeenCalledWith({ id: 7, role: "operator", statusId: 3 });
  expect(await (await reportsRouter.handle(http("/reports/7", "DELETE"))).json()).toEqual({ success: true, issueId: 7 });
  expect(remove).toHaveBeenCalledWith({ id: 7, role: "operator" });
  change.mockResolvedValue({ ok: false, status: 403, error: "Forbidden" });
  remove.mockResolvedValue({ ok: false, status: 404, error: "Missing" });
  expect((await reportsRouter.handle(statusRequest())).status).toBe(403);
  expect((await reportsRouter.handle(http("/reports/7", "DELETE"))).status).toBe(404);
});

test.each([
  ["matureContent", { matureContent: true }],
  ["expectedResolutionDate", { expectedResolutionDate: "2026-01-02T00:00:00.000Z" }],
] as const)("F_Moderation_9–10: update %s affects that field only", async (path, change) => {
  withSession("user");
  const call = () => reportsRouter.handle(http("/reports/7/" + path, "PUT", change));
  expect((await call()).status).toBe(403);
  expect(transaction).not.toHaveBeenCalled();
  withSession("operator");
  const findFirst = mock(async () => ({ issueId: 7 }));
  const chain = updateChain([{ issueId: 7, ...change }]);
  transaction.mockImplementation(async (run) => run({ query: { issues: { findFirst } }, update: () => chain }));
  expect((await call()).status).toBe(200);
  expect(chain.set).toHaveBeenCalledWith(change);
  findFirst.mockResolvedValue(undefined as never);
  expect((await call()).status).toBe(404);
  transaction.mockRejectedValue(new Error("simulated failure"));
  expect((await call()).status).toBe(500);
});

test("NF_Sec_8: only a valid service key can write a scan result", async () => {
  const original = process.env.BETTER_AUTH_SECRET;
  process.env.BETTER_AUTH_SECRET = "unit-only";
  try {
    withSession("superAdmin");
    const apply = spyOn(issueService, "applyLlmAnswer").mockResolvedValue({ ok: true, status: 200, data: { issueId: 7 } });
    const answer = (key?: string) => reportsRouter.handle(http("/reports/7/llm_answer", "PUT", { matureContent: true }, key ? { "x-service-key": key } : undefined));
    expect((await answer()).status).toBe(403);
    expect((await answer("wrong")).status).toBe(403);
    expect(apply).not.toHaveBeenCalled();
    expect((await answer("unit-only")).status).toBe(200);
    expect(apply).toHaveBeenCalledWith({ id: 7, matureContent: true });
    apply.mockResolvedValue({ ok: false, status: 404, error: "Missing" });
    expect((await answer("unit-only")).status).toBe(404);
  } finally {
    if (original === undefined) delete process.env.BETTER_AUTH_SECRET;
    else process.env.BETTER_AUTH_SECRET = original;
  }
});
