import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { PgDialect } from "drizzle-orm/pg-core";
import * as schema from "@/db/schema";
import { DrizzleIssueRepository, MinioObjectStorage, RabbitIssueQueue, randomIdGenerator, systemClock } from "@/issues/adapters";
import { IssuePersistError, IssueTypeMissingError } from "@/issues/issue-service";
import { STATUS, llmOutcome } from "@/issues/issue-rules";
import { createBucketInNotExist, putIntoBucket, putIntoBucketMultiple, removeFromBucket } from "@/utils/minio";
import { rabbitMQ } from "@/utils/rabbitmq";
import { select, transaction, update, putObject, removeObjects, removeObject, bucketExists, makeBucket, setBucketPolicy } from "./fixtures/dependencies";
import { updateChain } from "./http-fixture";

const repo = new DrizzleIssueRepository();
const createdAt = new Date("2026-01-01T00:00:00Z");
const base = { issueId: 7, userId: "owner", statusId: STATUS.VALIDATION, matureContent: false, createdAt };
const photo = new File(["x"], "fixture.png", { type: "image/png" });
const storage = { putFiles: mock(), removeFiles: mock() };
const input = { userId: "owner", latitude: "0", longitude: "0", shortDescription: "Tree", address: "Street", typeId: 3,
  clock: { now: () => createdAt }, ids: { next: () => "fixture" }, storage };

afterEach(() => {
  mock.restore();
  for (const stub of [select, transaction, update, putObject, removeObjects, removeObject, bucketExists, makeBucket, setBucketPolicy, storage.putFiles, storage.removeFiles]) {
    stub.mockReset();
  }
});

test("stored reports have a default author balance and missing records resolve to null", async () => {
  const builder = { from: mock(), leftJoin: mock(), where: mock(), limit: mock() };
  for (const fn of [builder.from, builder.leftJoin, builder.where]) fn.mockReturnValue(builder);
  builder.limit.mockResolvedValueOnce([{ ...base, authorPoints: null }]).mockResolvedValueOnce([{ ...base, authorPoints: 4 }]).mockResolvedValueOnce([]);
  select.mockReturnValue(builder);
  expect(await repo.findIssue(7)).toEqual({ ...base, authorPoints: 0 });
  expect(await repo.findIssue(7)).toEqual({ ...base, authorPoints: 4 });
  expect(await repo.findIssue(9)).toBeNull();
});

test.each(["missing type", "missing insert", "file rejected", "partial photos", "no attachment", "saved attachment"])("report repository creation: %s", async (mode) => {
  const saved = mode === "missing insert" ? [] : [base];
  const issueInsert = { values: mock(() => ({ returning: async () => saved })) };
  const photosInsert = { values: mock(() => ({ returning: async () => mode === "partial photos" ? [] : [{ filePath: "/sample.png" }] })) };
  const userUpdate = updateChain([]);
  const tx = {
    query: { issueTypes: { findFirst: async () => mode === "missing type" ? undefined : { typeId: 3 } } },
    insert: mock((table) => table === schema.issues ? issueInsert : photosInsert),
    update: mock(() => userUpdate),
  };
  transaction.mockImplementation(async (run) => run(tx));
  storage.putFiles.mockResolvedValue(["/sample.png"]);
  if (mode === "file rejected") storage.putFiles.mockRejectedValue(Error("file rejected"));
  const request = ["file rejected", "partial photos", "saved attachment"].includes(mode) ? { ...input, files: [photo] } : input;
  const result = repo.createIssue(request);
  if (mode === "missing type" || mode === "missing insert" || mode === "partial photos" || mode === "file rejected") {
    await expect(result).rejects.toBeInstanceOf(mode === "missing type" ? IssueTypeMissingError : mode === "file rejected" ? Error : IssuePersistError);
    expect(tx.update).not.toHaveBeenCalled();
  } else {
    expect(await result).toEqual(base);
    expect(issueInsert.values).toHaveBeenCalledWith(expect.objectContaining({ statusId: STATUS.VALIDATION, createdAt }));
    expect(tx.update).toHaveBeenCalledWith(schema.user);
    const points = userUpdate.set.mock.calls[0][0].points;
    expect(new PgDialect().sqlToQuery(points).sql).toContain("+ 1");
  }
  if (mode === "saved attachment") expect(photosInsert.values).toHaveBeenCalledWith([{ issueId: 7, filePath: "/sample.png", uploadedAt: createdAt }]);
  if (mode === "partial photos") expect(storage.removeFiles).toHaveBeenCalledWith([]);
});

test.each([0, -1])("status update updates points only for %d", async (delta) => {
  const update = updateChain([]);
  const tx = { update: mock(() => update) };
  transaction.mockImplementation(async (run) => run(tx));
  await repo.changeStatus(7, STATUS.REJECTED, "owner", delta);
  expect(update.set).toHaveBeenCalledWith({ statusId: STATUS.REJECTED });
  if (delta < 0) {
    expect(tx.update).toHaveBeenCalledWith(schema.user);
    expect(new PgDialect().sqlToQuery(update.set.mock.calls[1][0].points).sql).toMatch(/GREATEST.*- 1, 0/);
  } else expect(tx.update).toHaveBeenCalledTimes(1);
});

test.each([[false, false, 0], [true, false, 0], [true, true, 0], [true, true, -1]])("deletion, existing=%s, deleted=%s, delta=%s", async (exists, deletes, delta) => {
  const update = updateChain([]);
  const tx = {
    query: { issues: { findFirst: async () => exists ? base : undefined } },
    delete: mock((table) => ({
      where: () => ({ returning: async () => table === schema.photos ? [{ link: "fixture" }] : deletes ? [base] : [] }),
    })),
    update: mock(() => update),
  };
  transaction.mockImplementation(async (run) => run(tx));
  expect(await repo.deleteIssue(7, delta, storage)).toEqual(deletes ? { issueId: 7 } : null);
  if (exists) expect(storage.removeFiles).toHaveBeenCalledWith(["fixture"]);
  else expect(tx.delete).not.toHaveBeenCalled();
  expect(tx.update).toHaveBeenCalledTimes(deletes && delta < 0 ? 1 : 0);
});

test.each([false, true])("automatic outcome returns whether an issue was updated (%s)", async (exists) => {
  const chain = updateChain(exists ? [base] : []);
  update.mockReturnValue(chain);
  expect(await repo.applyLlm(7, llmOutcome(false))).toBe(exists);
  expect(chain.set).toHaveBeenCalledWith({ matureContent: true, statusId: STATUS.PROCESSING });
});

test("storage sends bytes to MinIO and cleans up a partial upload", async () => {
  process.env.MINIO_MAIN_BUCKET = "photos";
  const objects = new MinioObjectStorage();
  const ids = { next: mock().mockReturnValueOnce("one").mockReturnValueOnce("two").mockReturnValueOnce("three") };
  putObject.mockResolvedValueOnce({}).mockResolvedValueOnce({}).mockRejectedValueOnce(Error("down"));
  const [path] = await objects.putFiles([photo], 7, ids);
  expect(path).toContain("report_photos/7/one.png");
  expect(putObject.mock.calls[0][2]).toEqual(Buffer.from("x"));
  await expect(objects.putFiles([photo, photo], 7, ids)).rejects.toThrow("1 files rolled back");
  expect(removeObject).toHaveBeenCalledTimes(1);
  await objects.removeFiles([path]);
  expect(removeObjects).toHaveBeenCalledTimes(1);
  delete process.env.MINIO_MAIN_BUCKET;
});

test("MinIO bucket policy is written only when a bucket needs creation", async () => {
  bucketExists.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  await createBucketInNotExist("photos");
  expect(makeBucket).not.toHaveBeenCalled();
  await createBucketInNotExist("photos");
  expect(makeBucket).toHaveBeenCalledWith("photos");
  expect(JSON.parse(setBucketPolicy.mock.calls[0][1]).Statement[0].Resource).toEqual(["arn:aws:s3:::photos/*"]);
  await removeFromBucket("report/1.png", "photos");
  expect(removeObject).toHaveBeenCalledWith("photos", "report/1.png");
});

test("direct MinIO uploads use a generated filename when an ID generator is absent", async () => {
  const nextId = "00000000-0000-4000-8000-000000000007";
  const generate = spyOn(crypto, "randomUUID").mockReturnValue(nextId);
  putObject.mockResolvedValue({});
  const path = "/unit/report_photos/7/" + nextId + ".png";
  expect(await putIntoBucket(photo, 7, "unit")).toBe(path);
  expect(await putIntoBucketMultiple([photo], 7, "unit")).toEqual([path]);
  expect(generate).toHaveBeenCalledTimes(2);
});

test("queue, clock and identifier adapters forward their unit values", async () => {
  const publish = spyOn(rabbitMQ, "notifyIssueCreated").mockResolvedValue(undefined);
  const event = { issueId: 7, createdAt };
  await new RabbitIssueQueue().notifyCreated(event);
  expect(publish).toHaveBeenCalledWith(event);
  expect(systemClock.now()).toBeInstanceOf(Date);
  expect(randomIdGenerator.next()).toMatch(/^[a-f0-9-]{36}$/);
});
