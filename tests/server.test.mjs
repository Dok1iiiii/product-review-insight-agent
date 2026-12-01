import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const testDataDir = await fs.mkdtemp(path.join(os.tmpdir(), "review-agent-test-"));
process.env.DATA_DIR = testDataDir;

let server;
let baseUrl;

before(async () => {
  const { createAppServer } = await import("../server.js");
  server = await createAppServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  await fs.rm(testDataDir, { recursive: true, force: true });
});

async function json(pathname, options = {}) {
  const response = await fetch(`${baseUrl}${pathname}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      "X-User-Role": "admin",
      ...(options.headers || {})
    }
  });
  const payload = await response.json();
  return { response, payload };
}

test("健康检查与示例任务可用", async () => {
  const health = await json("/api/health");
  assert.equal(health.response.status, 200);
  assert.equal(health.payload.ok, true);

  const tasks = await json("/api/tasks");
  assert.equal(tasks.payload.tasks.length, 1);
  assert.ok(tasks.payload.tasks[0].summary.total >= 180);
});

test("分析接口完成文本解析并保存任务", async () => {
  const result = await json("/api/analyze", {
    method: "POST",
    body: JSON.stringify({
      name: "接口验收任务",
      rows: [
        {
          id: "API-1",
          content: "尺码偏小，客服回复也很慢。",
          rating: 2,
          date: "2026-11-30",
          sku: "验收商品",
          category: "服饰",
          hasImage: false
        }
      ],
      images: [],
      useModel: false
    })
  });
  assert.equal(result.response.status, 201);
  assert.equal(result.payload.task.summary.total, 1);
  assert.equal(result.payload.task.summary.negativeRate, 100);
});

test("运营用户看不到管理员任务", async () => {
  const result = await json("/api/tasks", {
    headers: { "X-User-Role": "operator" }
  });
  assert.equal(result.response.status, 200);
  assert.equal(result.payload.tasks.length, 0);
});

test("运营用户不能修改标签配置", async () => {
  const current = await json("/api/config");
  const result = await json("/api/config", {
    method: "PUT",
    headers: { "X-User-Role": "operator" },
    body: JSON.stringify({
      labels: current.payload.labels,
      thresholds: current.payload.thresholds
    })
  });
  assert.equal(result.response.status, 403);
});
