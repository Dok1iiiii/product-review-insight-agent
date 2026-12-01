import { analyzeTask, publicTaskSummary, recognizeStandaloneImage } from "./engine/analysis.js";
import { DEFAULT_LABELS, DEFAULT_THRESHOLDS } from "./engine/labels.js";
import { createDemoTask } from "./engine/seed.js";

const DB_NAME = "product-review-insight-static";
const STORE_NAME = "app-state";
const STATE_KEY = "database";
let cachedDb = null;
let loadPromise = null;

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("浏览器存储初始化失败"));
  });
}

async function readState() {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, "readonly");
    const request = transaction.objectStore(STORE_NAME).get(STATE_KEY);
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(request.error || new Error("读取本地任务失败"));
  });
}

async function writeState(databaseState) {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, "readwrite");
    transaction.objectStore(STORE_NAME).put(databaseState, STATE_KEY);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error("保存本地任务失败"));
  });
}

async function ensureDatabase() {
  if (cachedDb) return cachedDb;
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    const stored = await readState();
    if (stored?.config?.labels && Array.isArray(stored.tasks)) {
      cachedDb = stored;
      return cachedDb;
    }
    const labels = structuredClone(DEFAULT_LABELS);
    const thresholds = structuredClone(DEFAULT_THRESHOLDS);
    const demoTask = createDemoTask(labels, thresholds);
    demoTask.id = "task_demo_20261130";
    demoTask.engine = "local-rule";
    demoTask.warnings = [];
    cachedDb = {
      meta: {
        schemaVersion: 1,
        createdAt: new Date().toISOString(),
        mode: "browser"
      },
      config: { labels, thresholds },
      tasks: [demoTask]
    };
    await writeState(cachedDb);
    return cachedDb;
  })();
  return loadPromise;
}

function actorFrom(headers = {}) {
  const role =
    String(headers["X-User-Role"] || headers["x-user-role"] || "admin") === "operator"
      ? "operator"
      : "admin";
  return role === "operator"
    ? { id: "user_operator", name: "周可", role }
    : { id: "user_admin", name: "林知夏", role };
}

function canView(task, actor) {
  return actor.role === "admin" || task.owner?.id === actor.id;
}

function httpError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

export async function staticRequest(path, options = {}) {
  const databaseState = await ensureDatabase();
  const actor = actorFrom(options.headers);
  const method = String(options.method || "GET").toUpperCase();
  const body = options.body ? JSON.parse(options.body) : {};

  if (path === "/api/health") {
    return { ok: true, version: "1.0.0-pages", modelEnabled: false };
  }

  if (path === "/api/config" && method === "GET") {
    return {
      ...structuredClone(databaseState.config),
      runtime: {
        version: "1.0.0-pages",
        aiEnabled: false,
        engine: "浏览器本地规则引擎",
        maxReviews: 1000,
        maxImages: 200
      }
    };
  }

  if (path === "/api/config" && method === "PUT") {
    if (actor.role !== "admin") throw httpError("只有管理员可以修改标签库与阈值", 403);
    databaseState.config.labels = body.labels;
    databaseState.config.thresholds = body.thresholds;
    await writeState(databaseState);
    return structuredClone(databaseState.config);
  }

  if (path === "/api/tasks" && method === "GET") {
    return {
      tasks: databaseState.tasks
        .filter((task) => canView(task, actor))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((task) => publicTaskSummary(task, false))
    };
  }

  if (path === "/api/analyze" && method === "POST") {
    if (!Array.isArray(body.rows) || !body.rows.length) throw httpError("至少需要一条有效评价");
    if (body.rows.length > 1000) throw httpError("单次最多分析 1000 条评价");
    if (Array.isArray(body.images) && body.images.length > 200) {
      throw httpError("单批最多上传 200 张晒图");
    }
    const task = analyzeTask({
      name: body.name,
      rows: body.rows,
      images: body.images || [],
      labels: databaseState.config.labels,
      thresholds: databaseState.config.thresholds,
      owner: actor,
      source: body.source || "csv"
    });
    task.engine = "local-rule";
    task.warnings = [
      "GitHub Pages 演示版使用浏览器本地规则引擎；完整多模态模型需运行 Node 服务端。"
    ];
    databaseState.tasks.unshift(task);
    await writeState(databaseState);
    return {
      task: publicTaskSummary(task, false),
      engine: task.engine,
      warnings: task.warnings
    };
  }

  if (path === "/api/images/recognize" && method === "POST") {
    return {
      image: recognizeStandaloneImage(body, databaseState.config.thresholds)
    };
  }

  const taskMatch = path.match(/^\/api\/tasks\/([^/]+)$/);
  if (taskMatch) {
    const task = databaseState.tasks.find((candidate) => candidate.id === taskMatch[1]);
    if (!task || !canView(task, actor)) throw httpError("任务不存在或无权访问", 404);
    if (method === "GET") return { task: structuredClone(task) };
    if (method === "DELETE") {
      if (actor.role !== "admin") throw httpError("只有管理员可以彻底删除任务数据", 403);
      databaseState.tasks = databaseState.tasks.filter((candidate) => candidate.id !== task.id);
      await writeState(databaseState);
      return { ok: true };
    }
  }

  const rerunMatch = path.match(/^\/api\/tasks\/([^/]+)\/rerun$/);
  if (rerunMatch && method === "POST") {
    const original = databaseState.tasks.find((task) => task.id === rerunMatch[1]);
    if (!original || !canView(original, actor)) {
      throw httpError("任务不存在或无权访问", 404);
    }
    const task = analyzeTask({
      name: `${original.name.replace(/ · 复跑$/, "")} · 复跑`,
      rows: original.reviews.map((review) => ({
        id: review.id,
        content: review.content,
        rating: review.rating,
        date: review.date,
        nickname: review.nickname,
        sku: review.sku,
        category: review.category,
        hasImage: review.hasImage
      })),
      images: original.reviews
        .filter((review) => review.image?.dataUrl)
        .map((review) => ({
          reviewId: review.id,
          fileName: review.image.fileName,
          dataUrl: review.image.dataUrl
        })),
      labels: databaseState.config.labels,
      thresholds: databaseState.config.thresholds,
      owner: actor,
      source: "rerun"
    });
    task.engine = "local-rule";
    task.warnings = original.warnings || [];
    databaseState.tasks.unshift(task);
    await writeState(databaseState);
    return { task: publicTaskSummary(task, false) };
  }

  throw httpError("接口不存在", 404);
}
