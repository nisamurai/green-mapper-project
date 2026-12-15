import { expect, test } from "bun:test";
import { STATUS, canViewIssue, decideDelete, decideStatusTransition, describeListVisibility, isIssueVisibleInList, llmOutcome, validateIssueFiles, validateIssueText } from "@/issues/issue-rules";

const text = { shortDescription: "Tree", address: "Street" };
test.each([
  ["shortDescription", 200], ["address", 255], ["detailedDescription", 1000],
] as const)("F_Issue_5–7: length of %s is capped at %i", (field, limit) => {
  for (const length of [limit - 1, limit]) {
    expect(validateIssueText({ ...text, [field]: "a".repeat(length) })).toBeNull();
  }
  expect(validateIssueText({ ...text, [field]: "a".repeat(limit + 1) })).toContain(String(limit));
});

test.each(["shortDescription", "address"] as const)("required field %s rejects blanks", (field) => {
  expect(validateIssueText({ ...text, [field]: "" })).not.toBeNull();
  expect(validateIssueText({ ...text, [field]: "  " })).not.toBeNull();
  expect(validateIssueText({ ...text, detailedDescription: "" })).toBeNull();
});

const image = { name: "unit.png", type: "image/png", size: 3 * 1024 * 1024 };
test.each([[0, true], [1, true], [3, true], [4, false]])("F_Issue_8: %i files", (count, allowed) => {
  expect(validateIssueFiles(Array(count).fill(image)).ok).toBe(allowed);
});
test.each([["image/jpeg", true], ["image/png", true], ["image/gif", false]])("F_Issue_9: %s", (type, allowed) => {
  expect(validateIssueFiles([{ ...image, type }]).ok).toBe(allowed);
});
test.each([[-1, true], [0, true], [1, false]])("F_Issue_10: size delta %i byte", (delta, allowed) => {
  expect(validateIssueFiles([{ ...image, size: image.size + delta }]).ok).toBe(allowed);
  expect(validateIssueFiles(undefined)).toEqual({ ok: true });
});

const staff = new Set(["admin", "superAdmin", "operator"]);
const administrators = new Set(["admin", "superAdmin"]);
const allowedCases = [
  { from: [STATUS.PROCESSING], to: STATUS.IN_WORK, roles: administrators, delta: 0 },
  { from: [STATUS.PROCESSING, STATUS.IN_WORK], to: STATUS.REJECTED, roles: staff, delta: -1 },
  { from: [STATUS.IN_WORK, STATUS.DONE, STATUS.REJECTED, STATUS.VALIDATION], to: STATUS.PROCESSING, roles: administrators, delta: 0 },
  { from: [STATUS.IN_WORK], to: STATUS.DONE, roles: new Set(["operator"]), delta: 0 },
];

test.each([null, "user", "operator", "admin", "superAdmin"])("F_Moderation_3–8: decision table for %s", (role) => {
  for (const from of Object.values(STATUS)) {
    for (const to of Object.values(STATUS)) {
      const expected = allowedCases.find((rule) => rule.to === to && rule.from.includes(from as never) && rule.roles.has(role ?? ""));
      expect(decideStatusTransition({ role, fromStatusId: from, toStatusId: to })).toEqual({
        allowed: Boolean(expected), pointsDelta: expected?.delta ?? 0,
      });
    }
    const canDelete = staff.has(role ?? "") && (from === STATUS.DONE || from === STATUS.REJECTED);
    expect(decideDelete(role, from)).toEqual({ allowed: canDelete, pointsDelta: canDelete ? -1 : 0 });
  }
});

test.each([
  [null, STATUS.PROCESSING, false, false, true],
  [null, STATUS.VALIDATION, false, false, false],
  [{ id: "author" }, STATUS.VALIDATION, true, false, true],
  [{ id: "other", role: "superAdmin", hasAccessToMatureContent: true }, STATUS.VALIDATION, false, false, false],
  [{ id: "other", hasAccessToMatureContent: true }, STATUS.PROCESSING, true, false, true],
  [{ id: "other" }, STATUS.PROCESSING, true, false, false],
  [null, STATUS.VALIDATION, true, true, true],
] as const)("F_View_1–6: card visibility for %j", (viewer, statusId, matureContent, service, visible) => {
  expect(canViewIssue({ userId: "author", statusId, matureContent }, viewer, service)).toBe(visible);
});

test("F_List_2–5: own and dangerous filters depend on identity and access", () => {
  const query = { showMyOnly: true, showMatureOnly: true };
  const safe = { userId: "owner", statusId: STATUS.PROCESSING, matureContent: false };
  const mature = { ...safe, matureContent: true };
  const ownAccess = { id: "owner", hasAccessToMatureContent: true };
  expect(describeListVisibility(ownAccess, query)).toMatchObject({ restrictToUserId: "owner", onlyMature: true });
  expect(isIssueVisibleInList(safe, ownAccess, query)).toBe(false);
  expect(isIssueVisibleInList(mature, ownAccess, query)).toBe(true);
  expect(isIssueVisibleInList(mature, { id: "other" }, query)).toBe(false);
  expect(isIssueVisibleInList(safe, { id: "owner" }, query)).toBe(true);
  expect(isIssueVisibleInList(mature, { id: "other", hasAccessToMatureContent: true }, { ...query, showMyOnly: false })).toBe(true);
  expect(isIssueVisibleInList(safe, { id: "other", hasAccessToMatureContent: true }, { ...query, showMyOnly: false })).toBe(false);
});

test("F_Moderation_1: accepted scan keeps the report and leaves the mature flag clear", () => {
  expect(llmOutcome(true)).toMatchObject({ statusId: STATUS.PROCESSING, matureContent: false, pointsDelta: 0 });
});
