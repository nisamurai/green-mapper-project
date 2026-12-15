import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { usersRelations, user } from "@/db/schema";
import { RedisDrizzleCache } from "@/db/redis-cache";
import { rabbitMQ, RabbitMQService } from "@/utils/rabbitmq";
import { sendEmail } from "@/utils/email";

const fake = {
  redis: { get: mock(), set: mock(), del: mock(), sadd: mock(), smembers: mock(), flushdb: mock() },
  connect: mock(),
  transport: mock(),
  send: mock(),
};

mock.module("ioredis", () => ({ default: class { constructor() { return fake.redis; } } }));
mock.module("amqplib", () => ({ default: { connect: fake.connect } }));
mock.module("nodemailer", () => ({ default: { createTransport: fake.transport } }));

beforeEach(() => {
  for (const stub of [...Object.values(fake.redis), fake.connect, fake.transport, fake.send]) stub.mockReset();
  fake.redis.del.mockResolvedValue(1);
});

afterEach(async () => {
  await rabbitMQ.close();
});

test("Redis cache stores values with TTL, revives dates, and invalidates populated tables", async () => {
  const values = new Map<string, string>();
  fake.redis.get.mockImplementation(async (key) => values.get(key));
  fake.redis.set.mockImplementation(async (key, value) => values.set(key, value));
  const cache = new RedisDrizzleCache("redis://unit");
  expect(cache.strategy()).toBe("all");
  expect(await cache.get("user-id")).toBeUndefined();
  const response = [{ id: 7, name: "Unit", createdAt: new Date("2026-01-01T00:00:00Z") }];
  await cache.put("user-id", response, ["user"]);
  expect(fake.redis.set).toHaveBeenCalledWith(expect.stringContaining("user-id"), expect.any(String), "PX", 180_000);
  expect(fake.redis.sadd).toHaveBeenCalledWith("drizzle:table:user", "user-id");
  expect(await cache.get("user-id")).toEqual(response);
  fake.redis.smembers.mockResolvedValueOnce(["user-id"]).mockResolvedValueOnce([]);
  await cache.onMutate({ tables: [user, "empty"] });
  expect(fake.redis.smembers).toHaveBeenCalledWith("drizzle:table:user");
  expect(fake.redis.del).toHaveBeenCalledWith(expect.stringContaining("user-id"));
  expect(fake.redis.del).toHaveBeenCalledWith("drizzle:table:user");
  expect(fake.redis.del).not.toHaveBeenCalledWith("drizzle:table:empty");
  fake.redis.smembers.mockResolvedValue([]);
  await cache.onMutate({ tables: "empty" });
  expect(fake.redis.smembers).toHaveBeenLastCalledWith("drizzle:table:empty");
  expect(usersRelations).toBeDefined();
});

function broker() {
  const channel = {
    assertExchange: mock(), assertQueue: mock(), bindQueue: mock(), publish: mock(), once: mock(), waitForConfirms: mock(), close: mock(),
  };
  const connection = { createConfirmChannel: mock(async () => channel), on: mock(), close: mock() };
  fake.connect.mockResolvedValue(connection);
  return { channel, connection };
}

test.each([["1", "rabbitmq"], ["", "localhost"]])("broker chooses %s runtime (%s)", async (mode, host) => {
  const saved = process.env.IN_CONTAINER;
  process.env.IN_CONTAINER = mode;
  broker();
  const queue = new RabbitMQService();
  try {
    await queue.connect();
    expect(fake.connect).toHaveBeenCalledWith(expect.stringContaining(`@${host}:5672`));
  } finally {
    await queue.close();
    if (saved === undefined) delete process.env.IN_CONTAINER;
    else process.env.IN_CONTAINER = saved;
  }
});

test("queue refuses publishing without a channel and declares required retry topology", async () => {
  await expect(rabbitMQ.notifyIssueCreated({ issueId: 7, createdAt: new Date(0) })).rejects.toThrow("channel not available");
  const { channel, connection } = broker();
  await Promise.all([rabbitMQ.connect(), rabbitMQ.connect()]);
  expect(fake.connect).toHaveBeenCalledTimes(1);
  expect(channel.assertQueue).toHaveBeenCalledWith("issue.created.retry", {
    durable: true, arguments: { "x-dead-letter-exchange": "issues.exchange", "x-dead-letter-routing-key": "issue.created", "x-message-ttl": 5000, "x-max-length": 10000 },
  });
  expect(channel.bindQueue).toHaveBeenCalledWith("issue.created.dlq", "issues.dlx", "issue.created.dead");
  expect(connection.on).toHaveBeenCalledWith("error", expect.any(Function));
});

test.each([true, false])("publishes with confirmation and backpressure=%s", async (ready) => {
  const { channel, connection } = broker();
  channel.publish.mockReturnValue(ready);
  channel.once.mockImplementation((_name, notify) => notify());
  await rabbitMQ.connect();
  const createdAt = new Date("2026-01-01T00:00:00Z");
  await rabbitMQ.notifyIssueCreated({ issueId: 7, createdAt });
  const [exchange, key, payload, config] = channel.publish.mock.calls[0];
  expect([exchange, key]).toEqual(["issues.exchange", "issue.created"]);
  expect(JSON.parse(payload.toString())).toEqual({ issueId: 7, timestamp: createdAt.toISOString(), messageId: config.messageId });
  expect(channel.once).toHaveBeenCalledTimes(ready ? 0 : 1);
  expect(channel.waitForConfirms).toHaveBeenCalledOnce();
  await rabbitMQ.close();
  expect(channel.close).toHaveBeenCalledOnce();
  expect(connection.close).toHaveBeenCalledOnce();
});

test("connect failure can be retried", async () => {
  fake.connect.mockRejectedValueOnce(Error("offline"));
  await expect(rabbitMQ.connect()).rejects.toThrow("offline");
  const { channel } = broker();
  await rabbitMQ.connect();
  expect(channel.assertExchange).toHaveBeenCalledWith("issues.exchange", "topic", { durable: true });
});

test("connection errors replace the pending reconnect timer", async () => {
  const { connection } = broker();
  await rabbitMQ.connect();
  const first = { id: 1 };
  const second = { id: 2 };
  const schedule = spyOn(globalThis, "setTimeout").mockReturnValueOnce(first as never).mockReturnValueOnce(second as never);
  const clear = spyOn(globalThis, "clearTimeout").mockImplementation(() => {});
  try {
    const handleError = connection.on.mock.calls.find(([event]) => event === "error")![1];
    handleError(Error("failed"));
    handleError(Error("failed again"));
    expect(clear).toHaveBeenCalledWith(first);
    expect(schedule).toHaveBeenLastCalledWith(expect.any(Function), 5000);
    schedule.mock.calls[1][0]();
    expect(fake.connect).toHaveBeenCalledTimes(2);
    await Bun.sleep(0);
  } finally { schedule.mockRestore(); clear.mockRestore(); }
});

test.each(["465", "587", undefined])("SMTP config uses encryption only where expected: %s", async (port) => {
  const settings = { SMTP_HOST: "smtp.test", SMTP_PORT: port, SMTP_USER: "unit", SMTP_PASS: "dummy", SMTP_FROM: "from@test.invalid" };
  const original = Object.fromEntries(Object.keys(settings).map((key) => [key, process.env[key]]));
  for (const [key, value] of Object.entries(settings)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  try {
    fake.transport.mockReturnValue({ sendMail: fake.send });
    const data = { to: "to@test.invalid", subject: "Unit", text: "123456" };
    if (port) {
      await sendEmail(data);
      expect(fake.transport).toHaveBeenCalledWith(expect.objectContaining({ port: Number(port), secure: port === "465" }));
      expect(fake.send).toHaveBeenCalledWith(expect.objectContaining(data));
    } else {
      await expect(sendEmail(data)).rejects.toThrow("SMTP_PORT is missing");
      expect(fake.transport).not.toHaveBeenCalled();
    }
  } finally {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});
