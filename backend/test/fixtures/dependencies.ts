import { mock } from "bun:test";

export const verification = mock();
export const findUser = mock();
export const findUsers = mock();
export const getSession = mock();
export const select = mock();
export const transaction = mock();
export const update = mock();
export const putObject = mock();
export const removeObject = mock();
export const removeObjects = mock();
export const bucketExists = mock();
export const makeBucket = mock();
export const setBucketPolicy = mock();

mock.module("@/db/db", () => ({
  db: {
    query: { user: { findFirst: findUser, findMany: findUsers }, verification: { findFirst: verification } },
    select, transaction, update,
  },
}));
mock.module("../../src/index", () => ({
  minioClient: { putObject, removeObject, removeObjects, bucketExists, makeBucket, setBucketPolicy },
}));
