export function escapeHtml(value = "") {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

export function formatNumber(value) {
  return new Intl.NumberFormat("zh-CN").format(Number(value) || 0);
}

export function formatDateTime(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).format(date);
}

export function formatDate(value) {
  if (!value) return "—";
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(date);
}

export function parseCsv(text) {
  const clean = String(text || "").replace(/^\uFEFF/, "");
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;

  for (let index = 0; index < clean.length; index += 1) {
    const char = clean[index];
    const next = clean[index + 1];
    if (char === '"') {
      if (quoted && next === '"') {
        field += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
      continue;
    }
    if (char === "," && !quoted) {
      row.push(field);
      field = "";
      continue;
    }
    if ((char === "\n" || char === "\r") && !quoted) {
      if (char === "\r" && next === "\n") index += 1;
      row.push(field);
      if (row.some((cell) => cell.trim() !== "")) rows.push(row);
      row = [];
      field = "";
      continue;
    }
    field += char;
  }
  row.push(field);
  if (row.some((cell) => cell.trim() !== "")) rows.push(row);
  return rows;
}

const HEADER_ALIASES = {
  id: ["评价id", "评价 ID", "reviewid", "review_id", "id"],
  content: ["评价内容", "评论内容", "content", "review"],
  rating: ["评分", "星级", "rating", "score"],
  date: ["评价时间", "评论时间", "日期", "date", "created_at"],
  nickname: ["买家昵称", "昵称", "用户名", "nickname", "user"],
  sku: ["商品sku", "sku", "商品", "product"],
  hasImage: ["是否带图", "带图", "hasimage", "has_image"],
  category: ["商品类目", "类目", "category"]
};

function normalizeHeader(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replaceAll("_", "")
    .replaceAll(" ", "");
}

function findHeaderIndex(headers, field) {
  const aliases = HEADER_ALIASES[field].map(normalizeHeader);
  return headers.findIndex((header) => aliases.includes(normalizeHeader(header)));
}

function parseHasImage(value) {
  return /^(是|有|true|1|yes|y)$/i.test(String(value || "").trim());
}

function normalizeRating(value) {
  const rating = Number(String(value || "").replace("星", "").trim());
  return Number.isFinite(rating) ? rating : null;
}

function normalizeDate(value) {
  const text = String(value || "").trim();
  if (!text) return "";
  const normalized = text.replaceAll("/", "-").replace("年", "-").replace("月", "-").replace("日", "");
  const date = new Date(normalized.includes("T") ? normalized : `${normalized}T00:00:00`);
  return Number.isNaN(date.getTime()) ? "" : normalized.slice(0, 10);
}

export function validateCsv(text) {
  const table = parseCsv(text);
  if (table.length < 2) {
    throw new Error("CSV 至少需要表头和一行数据");
  }
  const headers = table[0];
  const required = ["id", "content", "sku"];
  const indexes = Object.fromEntries(
    Object.keys(HEADER_ALIASES).map((field) => [field, findHeaderIndex(headers, field)])
  );
  const missingHeaders = required.filter((field) => indexes[field] === -1);
  if (missingHeaders.length) {
    const names = missingHeaders.map((field) => HEADER_ALIASES[field][0]).join("、");
    throw new Error(`缺少必填表头：${names}`);
  }

  const seenIds = new Set();
  const validRows = [];
  const anomalies = [];
  table.slice(1).forEach((cells, index) => {
    const get = (field) => (indexes[field] >= 0 ? cells[indexes[field]] || "" : "");
    const row = {
      id: get("id").trim(),
      content: get("content").trim(),
      rating: normalizeRating(get("rating")),
      date: normalizeDate(get("date")),
      nickname: get("nickname").trim() || "匿名买家",
      sku: get("sku").trim(),
      category: get("category").trim() || "未分类",
      hasImage: parseHasImage(get("hasImage")),
      rowNumber: index + 2
    };
    const issues = [];
    if (!row.id) issues.push("缺少评价 ID");
    else if (seenIds.has(row.id)) issues.push("评价 ID 重复");
    if (!row.content) issues.push("缺少评价内容");
    if (!row.sku) issues.push("SKU 为空");
    if (row.rating === null || row.rating < 1 || row.rating > 5) issues.push("评分需为 1–5");
    if (get("date") && !row.date) issues.push("评价时间格式无效");
    if (row.id) seenIds.add(row.id);
    if (issues.length) anomalies.push({ ...row, issues });
    else validRows.push(row);
  });

  const dates = validRows.map((row) => row.date).filter(Boolean).sort();
  return {
    headers,
    total: table.length - 1,
    validRows,
    anomalies,
    timeRange: dates.length ? [dates[0], dates.at(-1)] : ["", ""]
  };
}

export function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function downloadText(filename, text, type = "text/plain;charset=utf-8") {
  downloadBlob(filename, new Blob(["\uFEFF", text], { type }));
}

export function makeCsvTemplate() {
  return [
    "评价ID,评价内容,评分,评价时间,买家昵称,商品SKU,是否带图,商品类目",
    'REV-001,"面料柔软，尺码合适，整体很满意。",5,2026-11-01,山茶小满,云感纯棉家居服,是,服饰',
    'REV-002,"洗一次就起球，线头也比较多，有点失望。",2,2026-11-03,晚风收藏家,柔雾针织开衫,是,服饰',
    'REV-003,"整体还可以，不过包装比较简单。",3,2026-11-05,一颗柚子,云朵加厚拖鞋,否,家居'
  ].join("\n");
}

export function anomaliesToCsv(anomalies) {
  const wrap = (value) => `"${String(value ?? "").replaceAll('"', '""')}"`;
  return [
    ["原始行号", "评价ID", "异常原因", "评价内容", "商品SKU"].map(wrap).join(","),
    ...anomalies.map((row) =>
      [
        row.rowNumber,
        row.id,
        row.issues.join("；"),
        row.content,
        row.sku
      ]
        .map(wrap)
        .join(",")
    )
  ].join("\n");
}

export function fileNameWithoutExtension(fileName) {
  return String(fileName || "").replace(/\.[^.]+$/, "");
}

export async function compressImage(file) {
  if (!["image/jpeg", "image/png"].includes(file.type)) {
    throw new Error("仅支持 JPG、PNG 图片");
  }
  const source = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error("图片读取失败"));
    reader.readAsDataURL(file);
  });

  const image = await new Promise((resolve, reject) => {
    const element = new Image();
    element.onload = () => resolve(element);
    element.onerror = () => reject(new Error("图片解码失败"));
    element.src = source;
  });

  const scale = Math.min(1, 1100 / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const context = canvas.getContext("2d", { alpha: false });
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.78);
}

export function debounce(fn, wait = 180) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
}

export function priorityClass(priority) {
  return priority === "P0" ? "priority-p0" : priority === "P1" ? "priority-p1" : "priority-p2";
}

export function sentimentMeta(sentiment) {
  if (sentiment === "positive") return { label: "好评", className: "status-good" };
  if (sentiment === "negative") return { label: "差评", className: "status-bad" };
  return { label: "中性", className: "status-neutral" };
}
