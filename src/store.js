import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { publicTaskSummary } from "./analysis.js";
import { DEFAULT_LABELS, DEFAULT_THRESHOLDS } from "./labels.js";
import { createDemoTask } from "./seed.js";

const moduleDir = path.dirname(fileURLToPath(import.meta.url));
const projectDir = path.resolve(moduleDir, "..");
const dataDir = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(projectDir, "data");
const dbPath = path.join(dataDir, "db.json");

let db = null;
let writeQueue = Promise.resolve();

function clone(value) {
  return structuredClone(value);
}

function sanitizeLabels(labels) {
  if (!Array.isArray(labels)) throw new Error("标签库必须是数组");
  const normalized = labels
    .map((label) => ({
      id: String(label.id || "").trim(),
      name: String(label.name || "").trim(),
      group: String(label.group || "自定义").trim(),
      color: String(label.color || "blue").trim(),
      keywords: Array.isArray(label.keywords)
        ? [...new Set(label.keywords.map((word) => String(word).trim()).filter(Boolean))]
        : [],
      enabled: label.enabled !== false
    }))
    .filter((label) => label.id && label.name);

  if (!normalized.some((label) => label.id === "other")) {
    normalized.push(DEFAULT_LABELS.find((label) => label.id === "other"));
  }
  if (normalized.length < 2 || normalized.length > 30) {
    throw new Error("标签数量应在 2 到 30 个之间");
  }
  return normalized;
}

function sanitizeThresholds(input = {}) {
  const sample = Number(input.rootCauseMinSamples);
  const ratio = Number(input.rootCauseMinRatio);
  const confidence = Number(input.imageReviewConfidence);
  const trend = Number(input.trendAnomalyMultiplier);
  return {
    rootCauseMinSamples:
      Number.isFinite(sample) && sample >= 1
        ? Math.round(sample)
        : DEFAULT_THRESHOLDS.rootCauseMinSamples,
    rootCauseMinRatio:
      Number.isFinite(ratio) && ratio > 0 && ratio <= 1
        ? ratio
        : DEFAULT_THRESHOLDS.rootCauseMinRatio,
    imageReviewConfidence:
      Number.isFinite(confidence) && confidence > 0 && confidence <= 1
        ? confidence
        : DEFAULT_THRESHOLDS.imageReviewConfidence,
    trendAnomalyMultiplier:
      Number.isFinite(trend) && trend > 1
        ? trend
        : DEFAULT_THRESHOLDS.trendAnomalyMultiplier
  };
}

async function persist() {
  writeQueue = writeQueue.then(async () => {
    await fs.mkdir(dataDir, { recursive: true });
    const tempPath = `${dbPath}.${process.pid}.tmp`;
    await fs.writeFile(tempPath, JSON.stringify(db), "utf8");
    await fs.rename(tempPath, dbPath).catch(async (error) => {
      if (error.code !== "EEXIST" && error.code !== "EPERM") throw error;
      await fs.copyFile(tempPath, dbPath);
      await fs.unlink(tempPath);
    });
  });
  return writeQueue;
}

async function createInitialDb() {
  const labels = clone(DEFAULT_LABELS);
  const thresholds = clone(DEFAULT_THRESHOLDS);
  const demoTask = createDemoTask(labels, thresholds);
  demoTask.id = "task_demo_20261130";
  demoTask.engine = "local-rule";
  demoTask.warnings = [];
  return {
    meta: {
      schemaVersion: 1,
      createdAt: new Date().toISOString()
    },
    config: {
      labels,
      thresholds
    },
    tasks: [demoTask]
  };
}

export async function initializeStore() {
  await fs.mkdir(dataDir, { recursive: true });
  try {
    const raw = await fs.readFile(dbPath, "utf8");
    db = JSON.parse(raw);
    if (!db?.config?.labels || !Array.isArray(db.tasks)) {
      throw new Error("数据库结构不完整");
    }
  } catch (error) {
    if (error.code !== "ENOENT" && !/数据库结构/.test(error.message)) throw error;
    db = await createInitialDb();
    await persist();
  }
  return db;
}

function ensureReady() {
  if (!db) throw new Error("数据存储尚未初始化");
}

function canView(task, actor) {
  return actor.role === "admin" || task.owner?.id === actor.id;
}

export function getConfig() {
  ensureReady();
  return clone(db.config);
}

export async function updateConfig({ labels, thresholds }, actor) {
  ensureReady();
  if (actor.role !== "admin") {
    const error = new Error("只有管理员可以修改标签库与阈值");
    error.statusCode = 403;
    throw error;
  }
  db.config.labels = sanitizeLabels(labels);
  db.config.thresholds = sanitizeThresholds(thresholds);
  await persist();
  return clone(db.config);
}

export function listTasks(actor) {
  ensureReady();
  return db.tasks
    .filter((task) => canView(task, actor))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((task) => publicTaskSummary(task, false));
}

export function getTask(id, actor) {
  ensureReady();
  const task = db.tasks.find((candidate) => candidate.id === id);
  if (!task || !canView(task, actor)) {
    const error = new Error("任务不存在或无权访问");
    error.statusCode = 404;
    throw error;
  }
  return clone(task);
}

export async function saveTask(task) {
  ensureReady();
  const index = db.tasks.findIndex((candidate) => candidate.id === task.id);
  if (index === -1) db.tasks.unshift(clone(task));
  else db.tasks[index] = clone(task);
  await persist();
  return publicTaskSummary(task, false);
}

export async function deleteTask(id, actor) {
  ensureReady();
  if (actor.role !== "admin") {
    const error = new Error("只有管理员可以彻底删除任务数据");
    error.statusCode = 403;
    throw error;
  }
  const index = db.tasks.findIndex((candidate) => candidate.id === id);
  if (index === -1) {
    const error = new Error("任务不存在");
    error.statusCode = 404;
    throw error;
  }
  db.tasks.splice(index, 1);
  await persist();
  return { ok: true };
}

export function databasePath() {
  return dbPath;
}
