import { expect, mock, test } from "bun:test";
import { IssueService, IssueTypeMissingError } from "@/issues/issue-service";
import { STATUS } from "@/issues/issue-rules";

const now = new Date("2026-01-01T00:00:00Z");
const issue = { issueId: 7, userId: "owner", statusId: STATUS.PROCESSING, matureContent: false, createdAt: now, authorPoints: 1 };
const input = { userId: "owner", latitude: "0", longitude: "0", typeId: 2, shortDescription: " Tree ", address: " Street " };

function fixture() {
  const repo = {
    createIssue: mock(async () => ({ ...issue, statusId: STATUS.VALIDATION })),
    findIssue: mock(async () => issue), statusExists: mock(async () => true),
    changeStatus: mock(async () => {}), deleteIssue: mock(async () => ({ issueId: 7 })),
    applyLlm: mock(async () => true),
  };
  const storage = { putFiles: mock(async () => []), removeFiles: mock(async () => {}) };
  const queue = { notifyCreated: mock(async () => {}) };
  return { repo, storage, queue, service: new IssueService(repo, storage, queue, { now: () => now }, { next: () => "file-id" }) };
}

test.each([now, now.toISOString(), null])("F_Issue_12: creation sends event for persisted time %j", async (createdAt) => {
  const { repo, queue, service } = fixture();
  repo.createIssue.mockResolvedValue({ ...issue, createdAt, statusId: STATUS.VALIDATION } as never);
  const result = await service.createReport({ ...input, detailedDescription: " detail " });
  expect(result).toMatchObject({ status: 201, data: { statusId: STATUS.VALIDATION } });
  expect(repo.createIssue).toHaveBeenCalledWith(expect.objectContaining({ shortDescription: "Tree", address: "Street", detailedDescription: "detail" }));
  expect(queue.notifyCreated).toHaveBeenCalledWith({ issueId: 7, createdAt: now });
});

test("F_Issue_4/9: invalid text or attachment never reaches persistence", async () => {
  const { repo, queue, service } = fixture();
  expect(await service.createReport({ ...input, address: "" })).toMatchObject({ status: 400 });
  const file = new File(["x"], "unit.gif", { type: "image/gif" });
  expect(await service.createReport({ ...input, files: [file] })).toMatchObject({ status: 422 });
  expect(repo.createIssue).not.toHaveBeenCalled();
  expect(queue.notifyCreated).not.toHaveBeenCalled();
});

test.each([[new IssueTypeMissingError(2), 400], [Error("cannot save attachment"), 500]])("creation handles %s", async (error, status) => {
  const { repo, queue, service } = fixture();
  repo.createIssue.mockRejectedValue(error);
  expect(await service.createReport(input)).toMatchObject({ status });
  expect(queue.notifyCreated).not.toHaveBeenCalled();
});

test("committed issue still returns 201 when publication fails", async () => {
  const { queue, service } = fixture();
  queue.notifyCreated.mockRejectedValue(Error("queue unavailable"));
  expect(await service.createReport(input)).toMatchObject({ status: 201 });
});

test("F_Moderation_5: reject deducts one point only on an allowed transition", async () => {
  const { repo, service } = fixture();
  expect(await service.changeStatus({ id: 7, statusId: STATUS.REJECTED, role: "user" })).toMatchObject({ status: 403 });
  expect(repo.changeStatus).not.toHaveBeenCalled();
  expect(await service.changeStatus({ id: 7, statusId: STATUS.REJECTED, role: "operator" })).toMatchObject({ status: 200 });
  expect(repo.changeStatus).toHaveBeenCalledWith(7, STATUS.REJECTED, "owner", -1);
  repo.statusExists.mockResolvedValue(false);
  expect(await service.changeStatus({ id: 7, statusId: 999, role: "operator" })).toMatchObject({ status: 400 });
  repo.findIssue.mockResolvedValue(null as never);
  expect(await service.changeStatus({ id: 7, statusId: STATUS.REJECTED, role: "operator" })).toMatchObject({ status: 404 });
});

test("F_Moderation_8: deletion handles forbidden, success and concurrent disappearance", async () => {
  const { repo, storage, service } = fixture();
  const request = { id: 7, role: "operator" };
  expect(await service.deleteIssue(request)).toMatchObject({ status: 403 });
  expect(repo.deleteIssue).not.toHaveBeenCalled();
  repo.findIssue.mockResolvedValue({ ...issue, statusId: STATUS.DONE } as never);
  expect(await service.deleteIssue(request)).toMatchObject({ status: 200, data: { issueId: 7 } });
  expect(repo.deleteIssue).toHaveBeenCalledWith(7, -1, storage);
  repo.deleteIssue.mockResolvedValue(null as never);
  expect(await service.deleteIssue(request)).toMatchObject({ status: 404 });
  repo.findIssue.mockResolvedValue(null as never);
  expect(await service.deleteIssue(request)).toMatchObject({ status: 404 });
});

test.each([false, true])("F_Moderation_1–2: automated answer mature=%s", async (matureContent) => {
  const { repo, service } = fixture();
  expect(await service.applyLlmAnswer({ id: 7, matureContent })).toMatchObject({ status: 200 });
  expect(repo.applyLlm).toHaveBeenCalledWith(7, { statusId: STATUS.PROCESSING, matureContent, pointsDelta: 0 });
  repo.applyLlm.mockResolvedValue(false);
  expect(await service.applyLlmAnswer({ id: 7, matureContent })).toMatchObject({ status: 404 });
  repo.findIssue.mockResolvedValue(null as never);
  expect(await service.applyLlmAnswer({ id: 7, matureContent })).toMatchObject({ status: 404 });
});
