import { escapeHtml, formatDateTime } from "./utils.js";

function safeFilePart(value) {
  return String(value || "舆情简报")
    .replace(/[\\/:*?"<>|]/g, "-")
    .replace(/\s+/g, "-")
    .slice(0, 80);
}

export function taskToMarkdown(task) {
  const brief = task.brief;
  const lines = [
    `# ${task.name}`,
    "",
    `> 生成时间：${formatDateTime(new Date().toISOString())}　分析引擎：${task.engine === "multimodal-model" ? "多模态模型" : "本地规则引擎"}`,
    "",
    "## 1. 本次分析概览",
    "",
    `- 样本量：${brief.overview.sampleSize} 条`,
    `- 时间范围：${brief.overview.timeRange}`,
    `- 差评率：${brief.overview.negativeRate}%`,
    `- 带图样本：${brief.overview.imageSamples} 条`,
    "",
    "## 2. 差评问题分布",
    "",
    ...brief.issueDistribution.map(
      (item, index) =>
        `${index + 1}. **${item.name}**：${item.count} 条（${item.ratio}%）。${item.note}`
    ),
    "",
    "## 3. 高频负面关键词",
    "",
    brief.keywords.length
      ? brief.keywords.map((item) => `${item.word}（${item.count} 次）`).join("、")
      : "暂无负面关键词。",
    "",
    "## 4. 晒图识别汇总",
    "",
    `- 图片样本：${brief.imageSummary.total} 张`,
    `- 已识别：${brief.imageSummary.analyzed} 张`,
    `- 待复核：${brief.imageSummary.pending} 张`,
    ...brief.imageSummary.defects.map((item) => `- ${item.name}：${item.count} 张`),
    "",
    "## 5. 核心根因",
    "",
    ...brief.rootCauses.flatMap((cause, index) => [
      `### 5.${index + 1} ${cause.name}（${cause.count} 条）`,
      "",
      cause.rootCause,
      "",
      ...cause.evidence.map((item) => `> ${item.content}\n> —— ${item.sku} · ${item.date} · ${item.reviewId}`),
      ""
    ]),
    "## 6. 优化建议",
    "",
    ...brief.suggestions.map(
      (item) => `- **${item.priority}｜${item.line}｜${item.title}**：${item.action}`
    ),
    "",
    `> ${brief.disclaimer}`,
    ""
  ];
  return lines.join("\n");
}

export function taskToWordHtml(task) {
  const brief = task.brief;
  const issueRows = brief.issueDistribution
    .map(
      (item, index) =>
        `<tr><td>${index + 1}</td><td>${escapeHtml(item.name)}</td><td>${item.count}</td><td>${item.ratio}%</td><td>${escapeHtml(item.note)}</td></tr>`
    )
    .join("");
  const rootSections = brief.rootCauses
    .map(
      (cause, index) => `
      <h3>5.${index + 1} ${escapeHtml(cause.name)}（${cause.count} 条）</h3>
      <p>${escapeHtml(cause.rootCause)}</p>
      ${cause.evidence
        .map(
          (item) =>
            `<blockquote>${escapeHtml(item.content)}<br>—— ${escapeHtml(item.sku)} · ${escapeHtml(item.date)} · ${escapeHtml(item.reviewId)}</blockquote>`
        )
        .join("")}`
    )
    .join("");
  const suggestionRows = brief.suggestions
    .map(
      (item) =>
        `<tr><td>${escapeHtml(item.priority)}</td><td>${escapeHtml(item.line)}</td><td>${escapeHtml(item.title)}</td><td>${escapeHtml(item.action)}</td></tr>`
    )
    .join("");
  const keywordText = brief.keywords.length
    ? brief.keywords.map((item) => `${escapeHtml(item.word)}（${item.count}）`).join("　")
    : "暂无负面关键词。";
  const imageRows = brief.imageSummary.defects
    .map((item) => `<tr><td>${escapeHtml(item.name)}</td><td>${item.count}</td></tr>`)
    .join("");

  return `<!DOCTYPE html>
<html xmlns:o="urn:schemas-microsoft-com:office:office"
      xmlns:w="urn:schemas-microsoft-com:office:word"
      xmlns="http://www.w3.org/TR/REC-html40">
<head>
<meta charset="utf-8">
<title>${escapeHtml(task.name)}</title>
<style>
  @page { size: A4; margin: 2cm; }
  body { font-family: "Microsoft YaHei", "SimSun", sans-serif; color: #252a31; font-size: 10.5pt; line-height: 1.7; }
  h1 { color: #244d72; font-size: 24pt; margin-bottom: 8pt; }
  h2 { color: #2e5579; font-size: 15pt; border-bottom: 1px solid #dce4eb; padding-bottom: 4pt; margin-top: 22pt; }
  h3 { color: #34495e; font-size: 12pt; }
  .meta { color: #737b84; margin-bottom: 24pt; }
  .overview { border: 1px solid #dfe5ea; background: #f7f9fb; padding: 12pt; margin: 12pt 0; }
  .overview span { display: inline-block; min-width: 150pt; margin: 4pt 0; }
  table { border-collapse: collapse; width: 100%; margin: 10pt 0 18pt; }
  th { background: #edf2f6; color: #2c5276; text-align: left; }
  th, td { border: 1px solid #dce3e9; padding: 7pt; vertical-align: top; }
  blockquote { border-left: 3px solid #8da7bd; margin: 8pt 0; padding: 6pt 12pt; background: #f7f9fb; color: #4e5964; }
  .note { color: #6f7881; font-size: 9pt; }
</style>
</head>
<body>
  <h1>${escapeHtml(task.name)}</h1>
  <div class="meta">商品评价舆情简报　生成时间：${escapeHtml(formatDateTime(new Date().toISOString()))}　分析引擎：${task.engine === "multimodal-model" ? "多模态模型" : "本地规则引擎"}</div>
  <h2>1. 本次分析概览</h2>
  <div class="overview">
    <span><strong>样本量</strong>　${brief.overview.sampleSize} 条</span><br>
    <span><strong>时间范围</strong>　${escapeHtml(brief.overview.timeRange)}</span><br>
    <span><strong>差评率</strong>　${brief.overview.negativeRate}%</span><br>
    <span><strong>带图样本</strong>　${brief.overview.imageSamples} 条</span>
  </div>
  <h2>2. 差评问题分布</h2>
  <table><thead><tr><th>序号</th><th>问题</th><th>数量</th><th>占比</th><th>说明</th></tr></thead><tbody>${issueRows}</tbody></table>
  <h2>3. 高频负面关键词</h2>
  <p>${keywordText}</p>
  <h2>4. 晒图识别汇总</h2>
  <p>图片样本 ${brief.imageSummary.total} 张，已识别 ${brief.imageSummary.analyzed} 张，待复核 ${brief.imageSummary.pending} 张。</p>
  <table><thead><tr><th>瑕疵类型</th><th>数量</th></tr></thead><tbody>${imageRows || "<tr><td>暂无已确认瑕疵</td><td>0</td></tr>"}</tbody></table>
  <h2>5. 核心根因</h2>
  ${rootSections || "<p>当前样本未达到根因生成阈值。</p>"}
  <h2>6. 优化建议</h2>
  <table><thead><tr><th>优先级</th><th>业务线</th><th>动作</th><th>执行说明</th></tr></thead><tbody>${suggestionRows}</tbody></table>
  <p class="note">${escapeHtml(brief.disclaimer)}</p>
</body>
</html>`;
}

export function downloadMarkdown(task) {
  const text = taskToMarkdown(task);
  const blob = new Blob([text], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${safeFilePart(task.name)}-舆情简报.md`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadWord(task) {
  const html = taskToWordHtml(task);
  const blob = new Blob(["\uFEFF", html], { type: "application/msword;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${safeFilePart(task.name)}-舆情简报.doc`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
