import fsSync from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  analyzeTask,
  recognizeStandaloneImage
} from "./src/analysis.js";
import { enhanceTaskWithAi } from "./src/model.js";
import {
  deleteTask,
  getConfig,
  getTask,
  initializeStore,
  listTasks,
  saveTask,
  updateConfig
} from "./src/store.js";

const moduleDir = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(moduleDir, "public");

function loadLocalEnv() {
  const envPath = path.join(moduleDir, ".env");
  if (!fsSync.existsSync(envPath)) return;
  const lines = fsSync.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const separator = trimmed.indexOf("=");
    if (separator === -1) continue;
    const key = trimmed.slice(0, separator).trim();
    const rawValue = trimmed.slice(separator + 1).trim();
    if (!key || process.env[key] !== undefined) continue;
    process.env[key] = rawValue.replace(/^['"]|['"]$/g, "");
  }
}

loadLocalEnv();

const port = Number(process.env.PORT) || 4173;
const host = process.env.HOST || "127.0.0.1";
const bodyLimit = 64 * 1024 * 1024;

const aiConfig = {
  enabled: Boolean(process.env.AI_API_KEY),
  apiKey: process.env.AI_API_KEY || "",
  endpoint: `${(process.env.AI_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "")}/chat/completions`,
  model: process.env.AI_MODEL || "gpt-4.1-mini",
  visionModel: process.env.AI_VISION_MODEL || process.env.AI_MODEL || "gpt-4.1-mini",
  timeoutMs: Number(process.env.AI_TIMEOUT_MS) || 45_000,
  textBatchSize: Number(process.env.AI_TEXT_BATCH_SIZE) || 30,
  maxImages: Number(process.env.AI_MAX_IMAGES) || 40
};

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2"
};

function setSecurityHeaders(response) {
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("X-Frame-Options", "DENY");
  response.setHeader("Referrer-Policy", "no-referrer");
  response.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  response.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
  );
}

function sendJson(response, status, payload) {
  setSecurityHeaders(response);
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  response.end(JSON.stringify(payload));
}

function sendError(response, error) {
  const status = error.statusCode || 500;
  if (status >= 500) console.error(error);
  sendJson(response, status, {
    error: status >= 500 ? "服务暂时不可用，请稍后重试。" : error.message,
    detail: process.env.NODE_ENV === "development" ? error.message : undefined
  });
}

async function readJsonBody(request) {
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > bodyLimit) {
      const error = new Error("请求数据过大，请压缩图片或减少单次批量");
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    const error = new Error("请求 JSON 格式错误");
    error.statusCode = 400;
    throw error;
  }
}

function actorFrom(request) {
  const role = request.headers["x-user-role"] === "operator" ? "operator" : "admin";
  if (role === "operator") {
    return {
      id: "user_operator",
      name: "周可",
      role: "operator"
    };
  }
  return {
    id: "user_admin",
    name: "林知夏",
    role: "admin"
  };
}

function validateAnalysisInput(body) {
  if (!Array.isArray(body.rows) || body.rows.length === 0) {
    const error = new Error("至少需要一条有效评价");
    error.statusCode = 400;
    throw error;
  }
  if (body.rows.length > 1000) {
    const error = new Error("V1.0 单次最多分析 1000 条评价");
    error.statusCode = 400;
    throw error;
  }
  if (Array.isArray(body.images) && body.images.length > 200) {
    const error = new Error("单批最多上传 200 张晒图");
    error.statusCode = 400;
    throw error;
  }
}

async function serveStatic(request, response, pathname) {
  const requested =
    pathname === "/" ? "index.html" : decodeURIComponent(pathname.replace(/^\/+/, ""));
  let filePath = path.resolve(publicDir, requested);
  if (!filePath.startsWith(`${publicDir}${path.sep}`) && filePath !== publicDir) {
    const error = new Error("非法路径");
    error.statusCode = 400;
    throw error;
  }
  try {
    const stats = await fs.stat(filePath);
    if (stats.isDirectory()) filePath = path.join(filePath, "index.html");
    const content = await fs.readFile(filePath);
    const extension = path.extname(filePath).toLowerCase();
    setSecurityHeaders(response);
    response.writeHead(200, {
      "Content-Type": MIME_TYPES[extension] || "application/octet-stream",
      "Cache-Control": "no-cache, max-age=0, must-revalidate"
    });
    response.end(content);
  } catch (error) {
    if (error.statusCode) throw error;
    if (path.extname(requested)) {
      const notFound = new Error("文件不存在");
      notFound.statusCode = 404;
      throw notFound;
    }
    const content = await fs.readFile(path.join(publicDir, "index.html"));
    setSecurityHeaders(response);
    response.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-cache"
    });
    response.end(content);
  }
}

async function handleApi(request, response, pathname) {
  const actor = actorFrom(request);

  if (request.method === "GET" && pathname === "/api/health") {
    return sendJson(response, 200, {
      ok: true,
      version: "1.0.0",
      modelEnabled: aiConfig.enabled
    });
  }

  if (request.method === "GET" && pathname === "/api/config") {
    return sendJson(response, 200, {
      ...getConfig(),
      runtime: {
        version: "1.0.0",
        aiEnabled: aiConfig.enabled,
        engine: aiConfig.enabled ? "多模态模型" : "本地规则引擎",
        maxReviews: 1000,
        maxImages: 200
      }
    });
  }

  if (request.method === "PUT" && pathname === "/api/config") {
    const body = await readJsonBody(request);
    const config = await updateConfig(body, actor);
    return sendJson(response, 200, config);
  }

  if (request.method === "GET" && pathname === "/api/tasks") {
    return sendJson(response, 200, {
      tasks: listTasks(actor)
    });
  }

  const taskMatch = pathname.match(/^\/api\/tasks\/([^/]+)$/);
  if (taskMatch && request.method === "GET") {
    return sendJson(response, 200, {
      task: getTask(taskMatch[1], actor)
    });
  }

  const rerunMatch = pathname.match(/^\/api\/tasks\/([^/]+)\/rerun$/);
  if (rerunMatch && request.method === "POST") {
    const original = getTask(rerunMatch[1], actor);
    const config = getConfig();
    const images = original.reviews
      .filter((review) => review.image?.dataUrl)
      .map((review) => ({
        reviewId: review.id,
        fileName: review.image.fileName,
        dataUrl: review.image.dataUrl
      }));
    const rerun = analyzeTask({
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
      images,
      labels: config.labels,
      thresholds: config.thresholds,
      owner: actor,
      source: "rerun"
    });
    const ai = await enhanceTaskWithAi(rerun, aiConfig, config.labels);
    rerun.engine = ai.engine;
    rerun.warnings = ai.warnings;
    const summary = await saveTask(rerun);
    return sendJson(response, 201, { task: summary });
  }

  if (taskMatch && request.method === "DELETE") {
    return sendJson(response, 200, await deleteTask(taskMatch[1], actor));
  }

  if (request.method === "POST" && pathname === "/api/analyze") {
    const body = await readJsonBody(request);
    validateAnalysisInput(body);
    const config = getConfig();
    const task = analyzeTask({
      name: body.name,
      rows: body.rows,
      images: body.images || [],
      labels: config.labels,
      thresholds: { ...config.thresholds, ...(body.thresholds || {}) },
      owner: actor,
      source: body.source || "csv"
    });
    const ai = body.useModel === false
      ? { used: false, engine: "local-rule", warnings: [] }
      : await enhanceTaskWithAi(task, aiConfig, config.labels);
    task.engine = ai.engine;
    task.warnings = ai.warnings;
    const summary = await saveTask(task);
    return sendJson(response, 201, {
      task: summary,
      engine: ai.engine,
      warnings: ai.warnings
    });
  }

  if (request.method === "POST" && pathname === "/api/images/recognize") {
    const body = await readJsonBody(request);
    if (!body.fileName) {
      const error = new Error("缺少图片文件名");
      error.statusCode = 400;
      throw error;
    }
    const config = getConfig();
    if (aiConfig.enabled && body.dataUrl) {
      const task = analyzeTask({
        name: "单图识别",
        rows: [
          {
            id: "IMAGE-ONLY",
            content: "仅上传晒图进行单图识别",
            rating: 3,
            date: new Date().toISOString().slice(0, 10),
            sku: "未绑定",
            hasImage: true
          }
        ],
        images: [
          {
            reviewId: "IMAGE-ONLY",
            fileName: body.fileName,
            dataUrl: body.dataUrl
          }
        ],
        labels: config.labels,
        thresholds: config.thresholds,
        owner: actor,
        source: "standalone-image"
      });
      await enhanceTaskWithAi(task, aiConfig, config.labels);
      return sendJson(response, 200, { image: task.reviews[0].image });
    }
    return sendJson(response, 200, {
      image: recognizeStandaloneImage(body, config.thresholds)
    });
  }

  if (pathname.startsWith("/api/")) {
    return sendJson(response, 404, { error: "接口不存在" });
  }

  return false;
}

export async function createAppServer() {
  await initializeStore();
  return http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url || "/", `http://${request.headers.host || host}`);
      if (url.pathname.startsWith("/api/")) {
        const handled = await handleApi(request, response, url.pathname);
        if (handled === false) sendJson(response, 404, { error: "接口不存在" });
      } else if (request.method === "GET" || request.method === "HEAD") {
        await serveStatic(request, response, url.pathname);
      } else {
        sendJson(response, 405, { error: "不允许的请求方法" });
      }
    } catch (error) {
      sendError(response, error);
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const server = await createAppServer();
  server.listen(port, host, () => {
    console.log(`商品评价舆情分析助手已启动: http://${host}:${port}`);
    console.log(`分析引擎: ${aiConfig.enabled ? "多模态模型" : "本地规则引擎（演示模式）"}`);
  });
}
