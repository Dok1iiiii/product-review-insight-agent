import { api, getRole, setRole } from "./api.js";
import { filterReviews, paginate, summarizeReviews } from "./analytics.js";
import {
  donutChart,
  issueBarChart,
  keywordBars,
  lineChart,
  meter,
  miniSparkline,
  wordCloud
} from "./charts.js";
import { downloadMarkdown, downloadWord } from "./exporter.js";
import { icon } from "./icons.js";
import {
  anomaliesToCsv,
  compressImage,
  debounce,
  downloadBlob,
  downloadText,
  escapeHtml,
  fileNameWithoutExtension,
  formatDate,
  formatDateTime,
  formatNumber,
  makeCsvTemplate,
  sentimentMeta,
  validateCsv
} from "./utils.js";

const VIEW_META = {
  dashboard: {
    breadcrumb: "工作台 / 概览看板",
    title: "经营舆情概览",
    label: "概览看板"
  },
  import: {
    breadcrumb: "工作台 / 数据导入",
    title: "导入与解析",
    label: "数据导入"
  },
  brief: {
    breadcrumb: "工作台 / 舆情简报",
    title: "可交付舆情简报",
    label: "舆情简报"
  },
  history: {
    breadcrumb: "工作台 / 历史任务",
    title: "历史分析任务",
    label: "历史任务"
  },
  labels: {
    breadcrumb: "配置 / 标签与阈值",
    title: "标签与判定阈值",
    label: "标签与阈值"
  }
};

function defaultFilters() {
  return {
    sku: "all",
    dateFrom: "",
    dateTo: "",
    sentiment: "all",
    issue: "all",
    keyword: "all",
    hasImage: "all",
    needsReview: "all"
  };
}

function defaultImportState() {
  return {
    fileName: "",
    taskName: "",
    validation: null,
    images: [],
    useModel: true,
    parsing: false,
    imageBusy: false
  };
}

const state = {
  role: getRole(),
  view: "dashboard",
  config: null,
  tasks: [],
  task: null,
  loading: true,
  filters: defaultFilters(),
  chartMode: "donut",
  keywordMode: "bars",
  reviewPage: 1,
  pageSize: 8,
  reviewSearch: "",
  historySearch: "",
  importState: defaultImportState(),
  drawer: "",
  modal: "",
  labelDraft: null,
  toastTimer: null,
  analysisTimer: null
};

function renderStaticIcons() {
  document.querySelectorAll("[data-nav-icon]").forEach((element) => {
    element.innerHTML = icon(element.dataset.navIcon, 18);
  });
  document.querySelectorAll("[data-static-icon]").forEach((element) => {
    element.innerHTML = icon(element.dataset.staticIcon, 18);
  });
}

function activeFilters() {
  return Object.entries(state.filters).some(
    ([key, value]) => (key === "dateFrom" || key === "dateTo" ? Boolean(value) : value !== "all")
  );
}

function taskDateRange(task) {
  const dates = task.reviews
    .map((review) => review.date)
    .filter(Boolean)
    .sort();
  return [dates[0] || "", dates.at(-1) || ""];
}

function statusBadge(sentiment) {
  const meta = sentimentMeta(sentiment);
  return `<span class="status-badge ${meta.className}"><i></i>${meta.label}</span>`;
}

function priorityBadge(priority) {
  return `<span class="priority-badge priority-${priority.toLowerCase()}">${escapeHtml(priority)}</span>`;
}

function tagChips(tags = [], limit = 3) {
  if (!tags.length) return '<span class="muted-text">—</span>';
  return `<span class="tag-list">${tags
    .slice(0, limit)
    .map((tag) => `<span class="tag-chip">${escapeHtml(tag.name)}</span>`)
    .join("")}</span>`;
}

function imageStatusBadge(image) {
  if (!image) return '<span class="image-state no-image">无图</span>';
  if (image.needsReview) {
    return `<span class="image-state review">${icon("eye", 13)}待复核</span>`;
  }
  return `<span class="image-state has-image">${icon("image", 13)}${escapeHtml(image.defect)}</span>`;
}

function emptyState({ title, description, action = "", actionLabel = "" }) {
  return `
    <section class="empty-state">
      <div class="empty-visual">
        <span></span><span></span><span></span>
        <div>${icon("chart", 34)}</div>
      </div>
      <h2>${escapeHtml(title)}</h2>
      <p>${escapeHtml(description)}</p>
      ${
        action
          ? `<button class="primary-button" type="button" data-action="${action}">${icon("plus", 17)}${escapeHtml(actionLabel)}</button>`
          : ""
      }
    </section>`;
}

function setShellState() {
  const meta = VIEW_META[state.view];
  document.querySelector("#breadcrumb").textContent = meta.breadcrumb;
  document.querySelector("#page-title").textContent = meta.title;
  document.title = `${meta.label} · 商品评价舆情分析助手`;
  document.querySelectorAll(".nav-item").forEach((button) => {
    button.classList.toggle("active", button.dataset.view === state.view);
  });
  document.querySelector("#history-count").textContent = formatNumber(state.tasks.length);
  document.querySelector("#context-task-name").textContent =
    state.task?.name || "暂未选择任务";
  document.querySelector("#context-task").classList.toggle("is-empty", !state.task);

  const roleName = document.querySelector("#role-name");
  const roleLabel = document.querySelector("#role-label");
  const userAvatar = document.querySelector(".user-avatar");
  if (state.role === "operator") {
    roleName.textContent = "周可";
    roleLabel.textContent = "运营用户";
    userAvatar.textContent = "周";
  } else {
    roleName.textContent = "林知夏";
    roleLabel.textContent = "管理员";
    userAvatar.textContent = "林";
  }

  if (state.config?.runtime) {
    document.querySelector("#engine-name").textContent = state.config.runtime.aiEnabled
      ? "多模态 Agent"
      : "本地规则引擎";
    document.querySelector("#engine-description").textContent = state.config.runtime.aiEnabled
      ? "真实模型已连接 · 文本与晒图双通道"
      : "演示模式 · 可配置多模态模型";
  }
}

function render() {
  setShellState();
  const app = document.querySelector("#app");
  if (!state.config) return;
  if (state.view === "import") app.innerHTML = renderImport();
  else if (state.view === "history") app.innerHTML = renderHistory();
  else if (state.view === "labels") app.innerHTML = renderLabels();
  else if (!state.task) app.innerHTML = renderNoTask();
  else if (state.view === "brief") app.innerHTML = renderBrief();
  else app.innerHTML = renderDashboard();
  app.setAttribute("aria-busy", "false");
}

function renderNoTask() {
  return `
    <div class="page-stack">
      ${emptyState({
        title: "还没有可查看的分析任务",
        description:
          state.role === "operator"
            ? "运营用户只能查看自己的任务。导入一份评价 CSV，完成第一条舆情分析。"
            : "导入评价 CSV 与晒图，系统会自动完成情感判定、问题打标和简报生成。",
        action: "go-import",
        actionLabel: "开始导入数据"
      })}
    </div>`;
}

function filterOptions(values, current, allLabel) {
  return [
    `<option value="all" ${current === "all" ? "selected" : ""}>${allLabel}</option>`,
    ...values.map(
      ({ value, label }) =>
        `<option value="${escapeHtml(value)}" ${current === value ? "selected" : ""}>${escapeHtml(label)}</option>`
    )
  ].join("");
}

function renderFilterBar(task) {
  const skus = [...new Set(task.reviews.map((review) => review.sku).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, "zh-CN"))
    .map((sku) => ({ value: sku, label: sku }));
  const issues = task.summary.issueStats.map((issue) => ({
    value: issue.id,
    label: issue.name
  }));
  const dateRange = taskDateRange(task);
  return `
    <section class="filter-panel" aria-label="分析筛选器">
      <div class="filter-leading">${icon("filter", 17)}<span>多维筛选</span></div>
      <label class="compact-field">
        <span>SKU</span>
        <select data-filter="sku">${filterOptions(skus, state.filters.sku, "全部 SKU")}</select>
      </label>
      <label class="compact-field date-field">
        <span>时间</span>
        <input type="date" data-filter="dateFrom" min="${dateRange[0]}" max="${dateRange[1]}" value="${escapeHtml(state.filters.dateFrom)}" aria-label="开始日期" />
        <i>至</i>
        <input type="date" data-filter="dateTo" min="${dateRange[0]}" max="${dateRange[1]}" value="${escapeHtml(state.filters.dateTo)}" aria-label="结束日期" />
      </label>
      <label class="compact-field">
        <span>情感</span>
        <select data-filter="sentiment">${filterOptions(
          [
            { value: "positive", label: "好评" },
            { value: "neutral", label: "中性" },
            { value: "negative", label: "差评" }
          ],
          state.filters.sentiment,
          "全部情感"
        )}</select>
      </label>
      <label class="compact-field">
        <span>问题</span>
        <select data-filter="issue">${filterOptions(issues, state.filters.issue, "全部问题")}</select>
      </label>
      <label class="compact-field">
        <span>晒图</span>
        <select data-filter="hasImage">${filterOptions(
          [
            { value: "true", label: "仅带图" },
            { value: "false", label: "仅无图" }
          ],
          state.filters.hasImage,
          "全部评价"
        )}</select>
      </label>
      <label class="compact-field">
        <span>复核</span>
        <select data-filter="needsReview">${filterOptions(
          [
            { value: "true", label: "仅待复核" },
            { value: "false", label: "已确认" }
          ],
          state.filters.needsReview,
          "全部状态"
        )}</select>
      </label>
      ${
        activeFilters()
          ? `<button class="text-button filter-clear" type="button" data-action="clear-filters">${icon("close", 14)}清除筛选</button>`
          : ""
      }
    </section>`;
}

function kpiCard({ label, value, unit, detail, iconName, tone, spark }) {
  return `
    <article class="kpi-card ${tone || ""}">
      <div class="kpi-top">
        <span class="kpi-icon">${icon(iconName, 18)}</span>
        <span class="kpi-label">${escapeHtml(label)}</span>
      </div>
      <div class="kpi-value">${escapeHtml(value)}<small>${escapeHtml(unit || "")}</small></div>
      <div class="kpi-bottom">
        <span>${detail}</span>
        ${spark || ""}
      </div>
    </article>`;
}

function renderDashboard() {
  const task = state.task;
  const filtered = filterReviews(task.reviews, state.filters);
  const summary = summarizeReviews(filtered);
  const hasFilters = activeFilters();
  const anomalies = summary.trend.filter((point) => point.anomaly);
  const latestAnomaly = anomalies.at(-1);
  const topIssue = summary.issueStats[0];
  const filteredIssueIds = summary.issueStats.slice(0, 3).map((issue) => issue.id);
  const rootCauses = hasFilters
    ? summary.issueStats.slice(0, 3).map((issue) => ({
        ...issue,
        rootCause:
          task.summary.rootCauses.find((cause) => cause.id === issue.id)?.rootCause ||
          "筛选样本中已出现稳定问题簇，建议结合代表性原文与业务现场复核根因。",
        evidence: filtered
          .filter(
            (review) =>
              review.sentiment === "negative" &&
              review.tags.some((tag) => tag.id === issue.id)
          )
          .slice(0, 3)
          .map((review) => ({
            reviewId: review.id,
            content: review.content,
            sku: review.sku,
            date: review.date
          }))
      }))
    : task.summary.rootCauses;
  const suggestions = task.summary.suggestions
    .filter((item) => !hasFilters || filteredIssueIds.includes(item.issueId))
    .slice(0, 4);
  const keywordChips = Object.entries(state.filters)
    .filter(([, value]) => value && value !== "all")
    .map(([, value]) => value);

  const searched = filtered.filter((review) => {
    if (!state.reviewSearch.trim()) return true;
    const query = state.reviewSearch.trim().toLowerCase();
    return [
      review.id,
      review.content,
      review.sku,
      review.nickname,
      ...(review.tags || []).map((tag) => tag.name)
    ]
      .join(" ")
      .toLowerCase()
      .includes(query);
  });
  const page = paginate(searched, state.reviewPage, state.pageSize);
  state.reviewPage = page.page;

  const actionLine =
    summary.total === 0
      ? "当前筛选范围没有评价，调整筛选条件后再查看。"
      : `优先处理「${topIssue?.name || "其他"}」：${
          topIssue
            ? `命中 ${topIssue.count} 条，占差评的 ${topIssue.ratio}%。`
            : "尚未形成稳定问题簇。"
        }${latestAnomaly ? ` ${latestAnomaly.date.slice(5)} 出现差评突增，建议复核同期批次。` : ""}`;

  return `
    <div class="page-stack dashboard-page">
      <section class="analysis-context">
        <div>
          <div class="analysis-context-line">
            <span class="live-dot"></span>
            <span>${hasFilters ? "筛选视图" : "本次分析已完成"}</span>
            <span class="dot-divider"></span>
            <span>${formatNumber(summary.total)} 条评价</span>
            ${state.task.warnings?.length ? `<span class="warning-inline">${icon("warning", 14)}${state.task.warnings.length} 条回退提示</span>` : ""}
          </div>
          <p>${escapeHtml(actionLine)}</p>
        </div>
        <div class="page-actions">
          <button class="secondary-button" type="button" data-action="go-brief">${icon("document", 16)}查看简报</button>
          <button class="primary-button" type="button" data-action="go-import">${icon("plus", 16)}新建分析</button>
        </div>
      </section>

      ${renderFilterBar(task)}
      ${
        state.filters.keyword !== "all"
          ? `<div class="active-query"><span>关键词筛选：</span><strong>${escapeHtml(state.filters.keyword)}</strong><button type="button" data-action="clear-keyword">${icon("close", 13)}</button></div>`
          : ""
      }

      <section class="kpi-grid">
        ${kpiCard({
          label: "评价总数",
          value: formatNumber(summary.total),
          unit: "条",
          detail: `好 / 中 / 差：${summary.positive} / ${summary.neutral} / ${summary.negative}`,
          iconName: "table",
          spark: miniSparkline(summary.trend, "blue")
        })}
        ${kpiCard({
          label: "好评率",
          value: summary.positiveRate.toFixed(1),
          unit: "%",
          detail: `${summary.positive} 条评价情感为正`,
          iconName: "check",
          tone: "good",
          spark: miniSparkline(summary.trend, "green")
        })}
        ${kpiCard({
          label: "差评率",
          value: summary.negativeRate.toFixed(1),
          unit: "%",
          detail: latestAnomaly ? `最近突增 ${latestAnomaly.date.slice(5)}` : `${summary.negative} 条差评待关注`,
          iconName: "alertCircle",
          tone: "bad",
          spark: miniSparkline(summary.trend, "red")
        })}
        ${kpiCard({
          label: "带图评价占比",
          value: summary.imageRate.toFixed(1),
          unit: "%",
          detail: `${summary.imageCount} 张晒图 · ${summary.pendingImageCount} 张待复核`,
          iconName: "image",
          tone: "warn"
        })}
      </section>

      <section class="chart-grid">
        <article class="panel chart-panel">
          <header class="panel-header">
            <div>
              <h3>问题分布</h3>
              <p>差评样本中的问题标签占比</p>
            </div>
            <div class="segmented-control" aria-label="问题分布图表切换">
              <button class="${state.chartMode === "donut" ? "active" : ""}" type="button" data-action="chart-mode" data-mode="donut">环形图</button>
              <button class="${state.chartMode === "bar" ? "active" : ""}" type="button" data-action="chart-mode" data-mode="bar">条形图</button>
            </div>
          </header>
          <div class="issue-chart-body ${state.chartMode === "donut" ? "donut-mode" : "bar-mode"}">
            ${
              state.chartMode === "donut"
                ? donutChart(summary.issueStats, formatNumber(summary.negative), "差评总数")
                : issueBarChart(summary.issueStats)
            }
          </div>
        </article>

        <article class="panel chart-panel">
          <header class="panel-header">
            <div>
              <h3>高频负面关键词</h3>
              <p>仅从差评原文抽取，可点击联动</p>
            </div>
            <div class="segmented-control">
              <button class="${state.keywordMode === "bars" ? "active" : ""}" type="button" data-action="keyword-mode" data-mode="bars">排行</button>
              <button class="${state.keywordMode === "cloud" ? "active" : ""}" type="button" data-action="keyword-mode" data-mode="cloud">词云</button>
            </div>
          </header>
          <div class="keyword-chart-body">
            ${state.keywordMode === "bars" ? keywordBars(summary.keywordStats) : wordCloud(summary.keywordStats)}
          </div>
        </article>

        <article class="panel chart-panel sku-panel">
          <header class="panel-header">
            <div>
              <h3>SKU 对比</h3>
              <p>差评率与 TOP 问题并列对照</p>
            </div>
            <button class="icon-button tiny" type="button" data-action="filter-high-risk" title="只看差评率最高 SKU">${icon("filter", 15)}</button>
          </header>
          <div class="sku-comparison">
            ${summary.skuStats
              .slice(0, 5)
              .map(
                (sku) => `
                <button class="sku-row" type="button" data-action="filter-sku" data-sku="${escapeHtml(sku.sku)}">
                  <span class="sku-name" title="${escapeHtml(sku.sku)}">${escapeHtml(sku.sku)}</span>
                  <span class="sku-meter">${meter(sku.negativeRate, sku.negativeRate >= 30 ? "bad" : "blue")}</span>
                  <strong class="${sku.negativeRate >= 30 ? "text-bad" : ""}">${sku.negativeRate.toFixed(1)}%</strong>
                  <span class="sku-issues">${sku.topIssues.map((issue) => escapeHtml(issue.name)).join(" · ") || "暂无差评"}</span>
                </button>`
              )
              .join("") || '<div class="chart-empty">当前筛选范围暂无 SKU 数据</div>'}
          </div>
        </article>

        <article class="panel chart-panel trend-panel">
          <header class="panel-header">
            <div>
              <h3>差评时间趋势</h3>
              <p>按评价日期聚合，橙色节点标记突增</p>
            </div>
            ${
              latestAnomaly
                ? `<span class="trend-alert">${icon("alertCircle", 14)}${escapeHtml(latestAnomaly.date)} 突增</span>`
                : '<span class="muted-pill">趋势平稳</span>'
            }
          </header>
          <div class="trend-chart-body">${lineChart(summary.trend)}</div>
        </article>
      </section>

      <section class="insight-grid">
        <article class="panel insight-panel root-panel">
          <header class="panel-header">
            <div>
              <div class="eyebrow">ROOT CAUSE</div>
              <h3>核心根因</h3>
              <p>仅展示达到样本阈值的结论，均可回指原文</p>
            </div>
            <button class="text-button" type="button" data-action="go-brief">完整简报 ${icon("arrowRight", 14)}</button>
          </header>
          <div class="root-list">
            ${
              rootCauses
                .slice(0, 3)
                .map(
                  (cause, index) => `
                  <div class="root-item">
                    <span class="root-index">${String(index + 1).padStart(2, "0")}</span>
                    <div>
                      <div class="root-title">
                        <strong>${escapeHtml(cause.name)}</strong>
                        <span>${cause.count} 条 · ${cause.ratio}%</span>
                      </div>
                      <p>${escapeHtml(cause.rootCause)}</p>
                      <button class="evidence-link" type="button" data-action="open-review" data-review-id="${escapeHtml(cause.evidence[0]?.reviewId || "")}">
                        ${icon("eye", 13)}查看代表原文
                      </button>
                    </div>
                  </div>`
                )
                .join("") ||
              '<div class="chart-empty tall">当前筛选范围未达到根因生成阈值。</div>'
            }
          </div>
        </article>

        <article class="panel insight-panel action-panel">
          <header class="panel-header">
            <div>
              <div class="eyebrow">NEXT ACTION</div>
              <h3>建议下一步</h3>
              <p>品控、运营、售后各给一个可执行动作</p>
            </div>
          </header>
          <div class="action-list">
            ${suggestions
              .map(
                (item) => `
                <div class="action-item">
                  ${priorityBadge(item.priority)}
                  <div>
                    <span class="action-line">${escapeHtml(item.line)}</span>
                    <strong>${escapeHtml(item.title)}</strong>
                    <p>${escapeHtml(item.action)}</p>
                  </div>
                </div>`
              )
              .join("")}
          </div>
        </article>
      </section>

      <section class="panel review-panel">
        <header class="panel-header review-header">
          <div>
            <h3>评价明细</h3>
            <p>共 ${formatNumber(searched.length)} 条，结论可回到原文与原图核对</p>
          </div>
          <div class="review-tools">
            <label class="search-field">
              ${icon("search", 16)}
              <input type="search" data-action="review-search" value="${escapeHtml(state.reviewSearch)}" placeholder="搜索评价、SKU 或评价 ID" />
            </label>
            <button class="secondary-button compact" type="button" data-action="go-brief">${icon("download", 15)}导出</button>
          </div>
        </header>
        ${
          page.items.length
            ? `
            <div class="table-wrap">
              <table class="data-table review-table">
                <thead>
                  <tr>
                    <th>评价内容</th>
                    <th>SKU</th>
                    <th>情感</th>
                    <th>问题标签</th>
                    <th>晒图识别</th>
                    <th>日期</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  ${page.items
                    .map(
                      (review) => `
                      <tr data-action="open-review" data-review-id="${escapeHtml(review.id)}">
                        <td>
                          <div class="review-cell">
                            <span class="rating-stars ${review.rating <= 2 ? "low" : ""}">${"★".repeat(review.rating)}${"☆".repeat(5 - review.rating)}</span>
                            <span class="review-id">${escapeHtml(review.id)}</span>
                            <p title="${escapeHtml(review.content)}">${escapeHtml(review.content)}</p>
                          </div>
                        </td>
                        <td><span class="sku-cell">${escapeHtml(review.sku)}</span></td>
                        <td>${statusBadge(review.sentiment)}</td>
                        <td>${tagChips(review.tags)}</td>
                        <td>${imageStatusBadge(review.image)}</td>
                        <td class="date-cell">${escapeHtml(review.date || "—")}</td>
                        <td><button class="row-link" type="button" data-action="open-review" data-review-id="${escapeHtml(review.id)}">${icon("arrowRight", 16)}</button></td>
                      </tr>`
                    )
                    .join("")}
                </tbody>
              </table>
            </div>
            <footer class="table-footer">
              <span>第 ${page.page} / ${page.totalPages} 页，每次加载 ${state.pageSize} 条</span>
              <div class="pagination">
                <button type="button" data-action="page-prev" ${page.page <= 1 ? "disabled" : ""}>${icon("arrowLeft", 15)}</button>
                <span>${page.page}</span>
                <button type="button" data-action="page-next" ${page.page >= page.totalPages ? "disabled" : ""}>${icon("arrowRight", 15)}</button>
              </div>
            </footer>`
            : `<div class="table-empty">${icon("search", 24)}<p>没有匹配的评价，尝试清除搜索或调整筛选条件。</p></div>`
        }
      </section>
    </div>`;
}

function renderImport() {
  const imported = state.importState;
  const validation = imported.validation;
  const boundImages = imported.images.filter((image) => image.reviewId);
  const unboundImages = imported.images.filter((image) => !image.reviewId);
  const modelEnabled = Boolean(state.config?.runtime?.aiEnabled);

  return `
    <div class="page-stack import-page">
      <section class="page-intro">
        <div>
          <div class="eyebrow">IMPORT → ANALYZE → INSIGHT</div>
          <h2>把一批评价变成可执行结论</h2>
          <p>V1.0 支持 CSV 评论与 JPG / PNG 晒图。每条 AI 结论都会保留原文或原图证据。</p>
        </div>
        <div class="step-indicator" aria-label="分析步骤">
          <span class="${!imported.fileName ? "active" : "done"}"><i>1</i>准备数据</span>
          <b></b>
          <span class="${imported.fileName ? "active" : ""}"><i>2</i>智能解析</span>
          <b></b>
          <span><i>3</i>查看结果</span>
        </div>
      </section>

      <section class="import-grid">
        <article class="panel import-main-card">
          <header class="panel-header">
            <div>
              <h3>01 · 导入评价 CSV</h3>
              <p>必填：评价 ID、评价内容、商品 SKU；字段无法通过校验的行不会进入分析</p>
            </div>
            <button class="text-button" type="button" data-action="download-template">${icon("download", 15)}下载标准模板</button>
          </header>

          <input type="file" id="csv-file-input" data-file-input="csv" accept=".csv,text/csv" hidden />
          <label
            class="dropzone ${imported.fileName ? "has-file" : ""}"
            for="csv-file-input"
            data-dropzone="csv"
          >
            ${
              imported.fileName
                ? `<span class="dropzone-icon success">${icon("check", 24)}</span>
                   <strong>${escapeHtml(imported.fileName)}</strong>
                   <p>${formatNumber(validation?.total || 0)} 行已读取，点击可重新选择</p>`
                : `<span class="dropzone-icon">${icon("upload", 26)}</span>
                   <strong>拖拽 CSV 到这里，或点击选择文件</strong>
                   <p>UTF-8 编码 · 单次最多 1,000 条评价</p>`
            }
          </label>

          ${
            validation
              ? `
              <div class="import-summary-grid">
                <div><span>总行数</span><strong>${formatNumber(validation.total)}</strong></div>
                <div><span>有效行</span><strong class="text-good">${formatNumber(validation.validRows.length)}</strong></div>
                <div><span>异常行</span><strong class="${validation.anomalies.length ? "text-bad" : ""}">${formatNumber(validation.anomalies.length)}</strong></div>
                <div><span>时间范围</span><strong class="small-value">${
                  validation.timeRange[0]
                    ? `${escapeHtml(validation.timeRange[0])} 至 ${escapeHtml(validation.timeRange[1])}`
                    : "未提供"
                }</strong></div>
              </div>
              ${
                validation.anomalies.length
                  ? `
                  <div class="validation-alert">
                    <span class="alert-icon">${icon("warning", 18)}</span>
                    <div>
                      <strong>发现 ${validation.anomalies.length} 行异常，本次分析将自动跳过</strong>
                      <p>可先下载异常明细，补齐字段后重新导入 CSV。</p>
                    </div>
                    <button class="text-button" type="button" data-action="download-anomalies">下载异常明细</button>
                  </div>
                  <div class="anomaly-table-wrap">
                    <table class="data-table compact-table">
                      <thead><tr><th>行号</th><th>评价 ID</th><th>异常原因</th><th>原文摘要</th></tr></thead>
                      <tbody>
                        ${validation.anomalies
                          .slice(0, 5)
                          .map(
                            (row) => `<tr><td>${row.rowNumber}</td><td>${escapeHtml(row.id || "—")}</td><td><span class="error-text">${escapeHtml(row.issues.join("；"))}</span></td><td>${escapeHtml(row.content || "—")}</td></tr>`
                          )
                          .join("")}
                      </tbody>
                    </table>
                  </div>`
                  : `<div class="validation-success">${icon("check", 17)}全部字段校验通过，可以开始分析。</div>`
              }`
              : ""
          }
        </article>

        <aside class="import-side">
          <article class="panel field-guide">
            <div class="eyebrow">FIELD GUIDE</div>
            <h3>CSV 字段规范</h3>
            <dl>
              <div><dt>评价 ID</dt><dd>唯一键，用于绑定晒图</dd><span>必填</span></div>
              <div><dt>评价内容</dt><dd>买家评价原文</dd><span>必填</span></div>
              <div><dt>评分</dt><dd>1–5 分，作为情感参考</dd><span>建议</span></div>
              <div><dt>评价时间</dt><dd>支持 YYYY-MM-DD</dd><span>建议</span></div>
              <div><dt>商品 SKU</dt><dd>用于分组与批次判断</dd><span>必填</span></div>
              <div><dt>是否带图</dt><dd>是 / 否；上传图片会自动更新</dd><span>建议</span></div>
            </dl>
          </article>
          <article class="panel privacy-note">
            ${icon("settings", 20)}
            <div>
              <strong>数据只在本地任务中使用</strong>
              <p>任务支持彻底删除。启用外部模型时，仅发送当前分析所需的评价与晒图。</p>
            </div>
          </article>
        </aside>
      </section>

      <section class="panel image-import-card">
        <header class="panel-header">
          <div>
            <h3>02 · 绑定评价晒图</h3>
            <p>图片文件名与评价 ID 相同可自动匹配；未绑定图片不进入统计</p>
          </div>
          <span class="image-counter">${imported.images.length} / 200 张</span>
        </header>
        <input type="file" id="image-file-input" data-file-input="images" accept=".jpg,.jpeg,.png,image/jpeg,image/png" multiple hidden />
        <div class="image-workbench">
          <label class="image-dropzone" for="image-file-input" data-dropzone="images">
            <span>${icon("image", 24)}</span>
            <strong>${imported.imageBusy ? "正在压缩图片…" : "拖拽或选择 JPG / PNG 晒图"}</strong>
            <p>文件名示例：REV-001.jpg，系统将据此匹配评价 ID</p>
          </label>
          <div class="image-binding-summary">
            <div><span>已自动绑定</span><strong>${boundImages.length}</strong></div>
            <div><span>待手动关联</span><strong class="${unboundImages.length ? "text-warn" : ""}">${unboundImages.length}</strong></div>
          </div>
        </div>
        ${
          imported.images.length
            ? `
            <div class="uploaded-images">
              ${imported.images
                .map(
                  (image) => `
                  <div class="uploaded-image-item ${image.reviewId ? "bound" : "unbound"}">
                    <img src="${image.dataUrl}" alt="${escapeHtml(image.fileName)}" />
                    <div class="uploaded-image-meta">
                      <strong title="${escapeHtml(image.fileName)}">${escapeHtml(image.fileName)}</strong>
                      ${
                        image.reviewId
                          ? `<span class="bound-id">${icon("check", 12)}已绑定 ${escapeHtml(image.reviewId)}</span>`
                          : `<label>关联评价 ID<input list="review-id-options" data-action="map-image" data-image-id="${image.id}" value="" placeholder="输入评价 ID" /></label>
                             <div class="single-image-line">
                               ${
                                 image.recognition
                                   ? `<span class="${image.recognition.needsReview ? "text-warn" : "text-good"}">${escapeHtml(image.recognition.defect)}</span>`
                                   : `<button type="button" data-action="single-image-check" data-image-id="${image.id}">单图识别</button>`
                               }
                             </div>`
                      }
                    </div>
                    <button class="icon-button mini" type="button" data-action="remove-image" data-image-id="${image.id}" aria-label="移除图片">${icon("close", 14)}</button>
                  </div>`
                )
                .join("")}
            </div>
            <datalist id="review-id-options">
              ${(validation?.validRows || [])
                .slice(0, 1000)
                .map((row) => `<option value="${escapeHtml(row.id)}">${escapeHtml(row.sku)}</option>`)
                .join("")}
            </datalist>`
            : ""
        }
      </section>

      <section class="panel launch-card">
        <div class="launch-form">
          <label class="form-field task-name-field">
            <span>任务名称</span>
            <input type="text" data-import-field="taskName" value="${escapeHtml(imported.taskName)}" placeholder="例如：11 月家居服差评复盘" maxlength="60" />
          </label>
          <label class="model-toggle ${modelEnabled ? "" : "disabled"}">
            <input type="checkbox" data-import-field="useModel" ${imported.useModel && modelEnabled ? "checked" : ""} ${modelEnabled ? "" : "disabled"} />
            <span class="switch"></span>
            <span>
              <strong>使用多模态模型</strong>
              <small>${modelEnabled ? "文本与图片将由真实模型解析" : "未配置密钥，当前使用本地规则引擎"}</small>
            </span>
          </label>
        </div>
        <div class="launch-action">
          <div>
            <strong>${validation ? `${formatNumber(validation.validRows.length)} 条有效评价` : "等待导入评价"}</strong>
            <span>${boundImages.length ? `${boundImages.length} 张晒图将参与识别` : "暂未绑定晒图"}</span>
          </div>
          <button class="primary-button large" type="button" data-action="start-analysis" ${!validation?.validRows.length || !imported.taskName.trim() ? "disabled" : ""}>
            ${icon("spark", 17)}开始智能分析
          </button>
        </div>
      </section>
    </div>`;
}

function renderBrief() {
  const task = state.task;
  const brief = task.brief;
  return `
    <div class="page-stack brief-page">
      <section class="page-intro brief-intro">
        <div>
          <div class="eyebrow">EXECUTIVE REPORT</div>
          <h2>六段式舆情简报</h2>
          <p>结论、证据与行动项已自动汇总，可导出 Markdown 或 Word 文档。</p>
        </div>
        <div class="page-actions">
          <button class="secondary-button" type="button" data-action="export-markdown">${icon("download", 16)}Markdown</button>
          <button class="primary-button" type="button" data-action="export-word">${icon("document", 16)}导出 Word</button>
        </div>
      </section>

      <article class="brief-paper">
        <header class="brief-cover">
          <div class="brief-brand">
            <span class="brand-mark small"><span></span><span></span><span></span></span>
            <span>REVIEW INSIGHT · 舆情简报</span>
          </div>
          <h1>${escapeHtml(task.name)}</h1>
          <div class="brief-meta">
            <span>${formatDateTime(task.createdAt)} 生成</span>
            <span>分析引擎：${task.engine === "multimodal-model" ? "多模态模型" : "本地规则引擎"}</span>
            <span>覆盖 ${formatNumber(brief.overview.sampleSize)} 条评价</span>
          </div>
        </header>

        <section class="brief-section">
          <div class="brief-section-heading"><span>01</span><div><h2>本次分析概览</h2><p>先看样本量与整体风险水位</p></div></div>
          <div class="brief-overview">
            <div><span>样本量</span><strong>${formatNumber(brief.overview.sampleSize)}<small>条</small></strong></div>
            <div><span>分析区间</span><strong class="brief-range">${escapeHtml(brief.overview.timeRange)}</strong></div>
            <div class="bad"><span>差评率</span><strong>${brief.overview.negativeRate}<small>%</small></strong></div>
            <div><span>带图样本</span><strong>${formatNumber(brief.overview.imageSamples)}<small>条</small></strong></div>
          </div>
        </section>

        <section class="brief-section">
          <div class="brief-section-heading"><span>02</span><div><h2>差评问题分布</h2><p>按差评样本占比降序</p></div></div>
          <div class="brief-issues">
            ${brief.issueDistribution
              .map(
                (issue, index) => `
                <div class="brief-issue-row">
                  <span class="brief-rank">${String(index + 1).padStart(2, "0")}</span>
                  <strong>${escapeHtml(issue.name)}</strong>
                  <span class="brief-issue-bar">${meter(issue.ratio, "blue")}</span>
                  <span>${issue.count} 条 · ${issue.ratio}%</span>
                  <p>${escapeHtml(issue.note)}</p>
                </div>`
              )
              .join("")}
          </div>
        </section>

        <section class="brief-section compact-brief-section">
          <div class="brief-section-heading"><span>03</span><div><h2>高频负面关键词</h2><p>只在差评中抽取，去除干扰词</p></div></div>
          <div class="report-keywords">
            ${brief.keywords
              .map((item, index) => `<span class="report-keyword ${index < 3 ? "top" : ""}">${escapeHtml(item.word)}<sup>${item.count}</sup></span>`)
              .join("") || '<span class="muted-text">暂无负面关键词</span>'}
          </div>
        </section>

        <section class="brief-section compact-brief-section">
          <div class="brief-section-heading"><span>04</span><div><h2>晒图识别汇总</h2><p>低置信度图片单列为待复核</p></div></div>
          <div class="image-report">
            <div class="image-report-total"><strong>${brief.imageSummary.total}</strong><span>图片样本</span></div>
            <div class="image-defect-list">
              ${
                brief.imageSummary.defects
                  .map((item) => `<span>${escapeHtml(item.name)}<strong>${item.count}</strong></span>`)
                  .join("") || '<span class="muted-text">暂无已确认瑕疵</span>'
              }
            </div>
            <div class="image-review-count"><span>${icon("alertCircle", 15)}待复核</span><strong>${brief.imageSummary.pending}</strong><small>不进入统计分子</small></div>
          </div>
        </section>

        <section class="brief-section">
          <div class="brief-section-heading"><span>05</span><div><h2>核心根因</h2><p>达到样本阈值后生成，附代表性原文</p></div></div>
          <div class="brief-causes">
            ${brief.rootCauses
              .slice(0, 4)
              .map(
                (cause, index) => `
                <article class="brief-cause">
                  <div class="cause-index">${String(index + 1).padStart(2, "0")}</div>
                  <div class="cause-body">
                    <div class="cause-title"><h3>${escapeHtml(cause.name)}</h3><span>${cause.count} 条 / ${cause.ratio}%</span></div>
                    <p>${escapeHtml(cause.rootCause)}</p>
                    <div class="cause-evidence">
                      ${cause.evidence
                        .map(
                          (item) => `
                          <button type="button" data-action="open-review" data-review-id="${escapeHtml(item.reviewId)}">
                            <span>“</span>${escapeHtml(item.content)}<small>${escapeHtml(item.sku)} · ${escapeHtml(item.date)}</small>
                          </button>`
                        )
                        .join("")}
                    </div>
                  </div>
                </article>`
              )
              .join("")}
          </div>
        </section>

        <section class="brief-section final-brief-section">
          <div class="brief-section-heading"><span>06</span><div><h2>优化建议</h2><p>按品控、运营、售后三条线拆解执行动作</p></div></div>
          <div class="suggestion-grid">
            ${["品控", "运营", "售后"]
              .map(
                (line) => `
                <div class="suggestion-column">
                  <div class="suggestion-column-title">
                    <span>${line === "品控" ? icon("settings", 17) : line === "运营" ? icon("chart", 17) : icon("user", 17)}</span>
                    <h3>${line}</h3>
                  </div>
                  ${brief.suggestions
                    .filter((item) => item.line === line)
                    .slice(0, 3)
                    .map(
                      (item) => `
                      <div class="suggestion-item">
                        ${priorityBadge(item.priority)}
                        <strong>${escapeHtml(item.title)}</strong>
                        <p>${escapeHtml(item.action)}</p>
                      </div>`
                    )
                    .join("")}
                </div>`
              )
              .join("")}
          </div>
        </section>

        <footer class="brief-footer">
          <p>${escapeHtml(brief.disclaimer)}</p>
          <span>由商品评价舆情分析助手生成</span>
        </footer>
      </article>
    </div>`;
}

function renderHistory() {
  const query = state.historySearch.trim().toLowerCase();
  const tasks = state.tasks.filter(
    (task) =>
      !query ||
      [task.name, ...(task.skus || [])].join(" ").toLowerCase().includes(query)
  );
  return `
    <div class="page-stack history-page">
      <section class="page-intro">
        <div>
          <div class="eyebrow">ANALYSIS ARCHIVE</div>
          <h2>每次分析，都可回看与复跑</h2>
          <p>任务快照保留分析口径、样本量与简报，可在同一规则下复跑新批次。</p>
        </div>
        <button class="primary-button" type="button" data-action="go-import">${icon("plus", 16)}新建分析</button>
      </section>

      <section class="panel history-panel">
        <header class="panel-header">
          <div>
            <h3>分析记录</h3>
            <p>${state.role === "admin" ? "管理员可查看全部任务" : "仅展示当前运营用户创建的任务"}</p>
          </div>
          <label class="search-field">
            ${icon("search", 16)}
            <input type="search" data-action="history-search" value="${escapeHtml(state.historySearch)}" placeholder="搜索任务或 SKU" />
          </label>
        </header>
        ${
          tasks.length
            ? `
            <div class="table-wrap">
              <table class="data-table history-table">
                <thead>
                  <tr><th>任务名称</th><th>分析时间</th><th>样本量</th><th>SKU</th><th>差评率</th><th>来源</th><th>操作</th></tr>
                </thead>
                <tbody>
                  ${tasks
                    .map(
                      (task) => `
                      <tr>
                        <td>
                          <button class="task-name-link" type="button" data-action="load-task" data-task-id="${escapeHtml(task.id)}">
                            <span class="task-doc-icon">${icon("document", 18)}</span>
                            <span><strong>${escapeHtml(task.name)}</strong><small>${formatNumber(task.summary.total)} 条评价 · ${task.engine === "multimodal-model" ? "多模态模型" : "本地规则引擎"}</small></span>
                          </button>
                        </td>
                        <td>${formatDateTime(task.createdAt)}</td>
                        <td>${formatNumber(task.summary.total)}</td>
                        <td><span class="sku-summary" title="${escapeHtml(task.skus.join("、"))}">${escapeHtml(task.skus.slice(0, 2).join("、"))}${task.skus.length > 2 ? ` +${task.skus.length - 2}` : ""}</span></td>
                        <td><span class="${task.summary.negativeRate >= 30 ? "text-bad strong" : "strong"}">${task.summary.negativeRate}%</span></td>
                        <td><span class="source-pill">${task.source === "demo" ? "示例" : task.source === "rerun" ? "复跑" : "CSV"}</span></td>
                        <td>
                          <div class="row-actions">
                            <button type="button" data-action="load-task" data-task-id="${escapeHtml(task.id)}" title="查看">${icon("eye", 15)}</button>
                            <button type="button" data-action="rerun-task" data-task-id="${escapeHtml(task.id)}" title="复跑">${icon("refresh", 15)}</button>
                            <button type="button" data-action="export-task" data-task-id="${escapeHtml(task.id)}" title="导出">${icon("download", 15)}</button>
                            ${
                              state.role === "admin"
                                ? `<button class="danger-icon" type="button" data-action="delete-task" data-task-id="${escapeHtml(task.id)}" title="删除">${icon("trash", 15)}</button>`
                                : ""
                            }
                          </div>
                        </td>
                      </tr>`
                    )
                    .join("")}
                </tbody>
              </table>
            </div>`
            : `
            <div class="history-empty">
              ${icon("history", 28)}
              <h3>${query ? "没有找到匹配任务" : "还没有历史任务"}</h3>
              <p>${query ? "换个关键词再试试。" : "完成一次评价导入后，任务会自动保存在这里。"}</p>
            </div>`
        }
      </section>
    </div>`;
}

function labelUsageCount(labelId) {
  if (!state.task) return 0;
  return state.task.reviews.filter((review) =>
    (review.tags || []).some((tag) => tag.id === labelId)
  ).length;
}

function renderLabels() {
  const config = state.config;
  const thresholds = config.thresholds;
  const editable = state.role === "admin";
  return `
    <div class="page-stack labels-page">
      <section class="page-intro">
        <div>
          <div class="eyebrow">AGENT CONFIGURATION</div>
          <h2>让标签和阈值贴合你的业务</h2>
          <p>标签词库决定问题命中，阈值决定何时输出根因与进入人工复核。</p>
        </div>
        ${
          editable
            ? `<div class="page-actions"><button class="secondary-button" type="button" data-action="add-label">${icon("plus", 16)}新增标签</button><button class="primary-button" type="button" data-action="save-config">${icon("check", 16)}保存配置</button></div>`
            : '<span class="readonly-badge">运营用户 · 只读</span>'
        }
      </section>

      ${
        !editable
          ? `<div class="permission-banner">${icon("alertCircle", 18)}<div><strong>当前为运营用户</strong><p>可导入数据、发起分析、导出简报；标签体系与判定阈值仅管理员可修改。</p></div></div>`
          : ""
      }

      <section class="threshold-grid">
        <article class="panel threshold-card">
          <div class="threshold-icon">${icon("chart", 18)}</div>
          <div>
            <span>根因最小样本数</span>
            <strong><input type="number" min="1" max="1000" value="${thresholds.rootCauseMinSamples}" data-config-threshold="rootCauseMinSamples" ${editable ? "" : "disabled"} /><small>条</small></strong>
            <p>达到该样本量后生成根因判断。</p>
          </div>
        </article>
        <article class="panel threshold-card">
          <div class="threshold-icon">${icon("image", 18)}</div>
          <div>
            <span>图片复核置信度</span>
            <strong><input type="number" min="0.1" max="1" step="0.05" value="${thresholds.imageReviewConfidence}" data-config-threshold="imageReviewConfidence" ${editable ? "" : "disabled"} /></strong>
            <p>低于该阈值的图片标记为待复核。</p>
          </div>
        </article>
        <article class="panel threshold-card">
          <div class="threshold-icon">${icon("alertCircle", 18)}</div>
          <div>
            <span>趋势突增倍数</span>
            <strong><input type="number" min="1.1" max="5" step="0.1" value="${thresholds.trendAnomalyMultiplier}" data-config-threshold="trendAnomalyMultiplier" ${editable ? "" : "disabled"} /><small>×</small></strong>
            <p>高于近期均值该倍数时标记突增。</p>
          </div>
        </article>
      </section>

      <section class="panel labels-panel">
        <header class="panel-header">
          <div>
            <h3>问题标签体系</h3>
            <p>预设 8 个一级标签，可按类目继续细化关键词</p>
          </div>
          <span class="muted-pill">${config.labels.filter((label) => label.enabled !== false).length} 个启用</span>
        </header>
        <div class="label-grid">
          ${config.labels
            .map((label) => {
              const usage = labelUsageCount(label.id);
              return `
              <article class="label-card ${label.enabled === false ? "disabled" : ""}">
                <div class="label-card-head">
                  <span class="label-mark label-${escapeHtml(label.color)}">${icon("tags", 17)}</span>
                  <div>
                    <h3>${escapeHtml(label.name)}</h3>
                    <span>${escapeHtml(label.group || "未分组")}</span>
                  </div>
                  <span class="label-state ${label.enabled === false ? "off" : "on"}">${label.enabled === false ? "已停用" : "启用"}</span>
                </div>
                <div class="label-keywords">
                  ${
                    (label.keywords || [])
                      .slice(0, 7)
                      .map((keyword) => `<span>${escapeHtml(keyword)}</span>`)
                      .join("") || '<span class="muted-text">兜底标签，无关键词</span>'
                  }
                  ${label.keywords.length > 7 ? `<span>+${label.keywords.length - 7}</span>` : ""}
                </div>
                <footer class="label-card-footer">
                  <span>当前任务命中 ${formatNumber(usage)} 条</span>
                  ${
                    editable
                      ? `<button class="text-button" type="button" data-action="edit-label" data-label-id="${escapeHtml(label.id)}">编辑 ${icon("arrowRight", 13)}</button>`
                      : ""
                  }
                </footer>
              </article>`;
            })
            .join("")}
        </div>
      </section>
    </div>`;
}

function renderReviewDrawer(review) {
  if (!review) return "";
  const meta = sentimentMeta(review.sentiment);
  return `
    <div class="drawer-backdrop" data-action="close-drawer"></div>
    <aside class="detail-drawer" role="dialog" aria-modal="true" aria-labelledby="drawer-title">
      <header class="drawer-header">
        <div>
          <div class="eyebrow">REVIEW EVIDENCE</div>
          <h2 id="drawer-title">评价详情</h2>
        </div>
        <button class="icon-button" type="button" data-action="close-drawer" aria-label="关闭">${icon("close", 18)}</button>
      </header>
      <div class="drawer-body">
        <div class="drawer-review-head">
          <div class="drawer-avatar">${escapeHtml(review.nickname.slice(0, 1))}</div>
          <div>
            <strong>${escapeHtml(review.nickname)}</strong>
            <span>${escapeHtml(review.id)} · ${escapeHtml(review.date || "日期未提供")}</span>
          </div>
          ${statusBadge(review.sentiment)}
        </div>
        <div class="drawer-rating">
          <span class="rating-stars ${review.rating <= 2 ? "low" : ""}">${"★".repeat(review.rating)}${"☆".repeat(5 - review.rating)}</span>
          <span>${review.rating}.0 分</span>
          <span class="dot-divider"></span>
          <span>${escapeHtml(review.sku)}</span>
        </div>
        <blockquote class="original-review">${escapeHtml(review.content)}</blockquote>

        <section class="drawer-section">
          <h3>AI 结构化结论</h3>
          <div class="analysis-result-grid">
            <div><span>情感判定</span><strong class="${meta.className}-text">${meta.label}</strong></div>
            <div><span>问题标签</span><div>${tagChips(review.tags)}</div></div>
            <div><span>问题关键词</span><div class="mini-chips">${
              (review.keywords || []).map((item) => `<span>${escapeHtml(item.word)}</span>`).join("") ||
              '<span class="muted-text">无</span>'
            }</div></div>
          </div>
          <div class="ai-explanation">
            ${icon("spark", 17)}
            <div><strong>一句话解读</strong><p>${escapeHtml(review.aiReason)}</p></div>
          </div>
        </section>

        <section class="drawer-section">
          <h3>晒图识别</h3>
          ${
            review.image
              ? `
              <div class="drawer-image-wrap">
                ${
                  review.image.dataUrl
                    ? `<img src="${review.image.dataUrl}" alt="${escapeHtml(review.image.fileName)}" />`
                    : '<div class="image-unavailable">图片已清理或未保留</div>'
                }
                <div class="drawer-image-info">
                  <div>
                    <strong>${escapeHtml(review.image.defect)}</strong>
                    <span class="${review.image.needsReview ? "text-warn" : "text-good"}">${review.image.needsReview ? "待人工复核" : "已确认"}</span>
                  </div>
                  <p>置信度 ${(review.image.confidence * 100).toFixed(0)}% · ${review.image.source === "multimodal-model" ? "多模态模型" : "本地规则"}</p>
                  <small>${escapeHtml(review.image.evidence)}</small>
                </div>
              </div>`
              : '<div class="no-evidence">该评价未上传晒图。</div>'
          }
        </section>
      </div>
      <footer class="drawer-footer">
        <span>${icon("alertCircle", 14)}AI 结论仅作辅助，请结合原文与原图复核</span>
      </footer>
    </aside>`;
}

function openReview(reviewId) {
  const review = state.task?.reviews.find((item) => item.id === reviewId);
  if (!review) return;
  state.drawer = reviewId;
  document.querySelector("#drawer-root").innerHTML = renderReviewDrawer(review);
  requestAnimationFrame(() => document.body.classList.add("overlay-open"));
}

function closeDrawer() {
  state.drawer = "";
  document.querySelector("#drawer-root").innerHTML = "";
  document.body.classList.remove("overlay-open");
}

function openModal(html, className = "") {
  state.modal = className;
  document.querySelector("#modal-root").innerHTML = `
    <div class="modal-backdrop" data-action="close-modal"></div>
    <div class="modal-card ${className}" role="dialog" aria-modal="true">
      ${html}
    </div>`;
  requestAnimationFrame(() => document.body.classList.add("overlay-open"));
}

function closeModal() {
  state.modal = "";
  state.labelDraft = null;
  document.querySelector("#modal-root").innerHTML = "";
  if (!state.drawer) document.body.classList.remove("overlay-open");
}

function openTaskSwitcher() {
  openModal(
    `
    <header class="modal-header">
      <div><div class="eyebrow">ACTIVE TASK</div><h2>切换分析任务</h2></div>
      <button class="icon-button" type="button" data-action="close-modal">${icon("close", 18)}</button>
    </header>
    <div class="modal-body task-switcher-list">
      ${
        state.tasks
          .map(
            (task) => `
            <button class="task-switcher-item ${task.id === state.task?.id ? "active" : ""}" type="button" data-action="load-task" data-task-id="${escapeHtml(task.id)}">
              <span class="task-doc-icon">${icon("document", 18)}</span>
              <span><strong>${escapeHtml(task.name)}</strong><small>${formatDateTime(task.createdAt)} · ${formatNumber(task.summary.total)} 条</small></span>
              ${task.id === state.task?.id ? `<span class="selected-mark">${icon("check", 15)}</span>` : ""}
            </button>`
          )
          .join("") || '<div class="modal-empty">当前账号还没有分析任务。</div>'
      }
    </div>
    <footer class="modal-footer"><button class="secondary-button" type="button" data-action="go-import">${icon("plus", 15)}新建分析</button></footer>`,
    "task-switcher-modal"
  );
}

function openRoleSwitcher() {
  openModal(
    `
    <header class="modal-header">
      <div><div class="eyebrow">ROLE PREVIEW</div><h2>切换角色视图</h2></div>
      <button class="icon-button" type="button" data-action="close-modal">${icon("close", 18)}</button>
    </header>
    <div class="modal-body role-options">
      <button class="role-option ${state.role === "admin" ? "active" : ""}" type="button" data-action="choose-role" data-role="admin">
        <span class="role-option-icon">${icon("settings", 20)}</span>
        <span><strong>管理员</strong><small>维护标签库、配置阈值、查看与删除全部任务</small></span>
        ${state.role === "admin" ? icon("check", 16) : ""}
      </button>
      <button class="role-option ${state.role === "operator" ? "active" : ""}" type="button" data-action="choose-role" data-role="operator">
        <span class="role-option-icon">${icon("user", 20)}</span>
        <span><strong>运营用户</strong><small>导入数据、发起分析、导出简报、管理自己的任务</small></span>
        ${state.role === "operator" ? icon("check", 16) : ""}
      </button>
    </div>
    <footer class="modal-footer"><p class="modal-note">${icon("alertCircle", 14)}本地演示的角色访问控制由请求头标识，生产部署请接入真实登录鉴权。</p></footer>`,
    "role-modal"
  );
}

function labelForm(label) {
  const isOther = label.id === "other";
  return `
    <header class="modal-header">
      <div><div class="eyebrow">LABEL CONFIG</div><h2>${label.isNew ? "新增问题标签" : "编辑问题标签"}</h2></div>
      <button class="icon-button" type="button" data-action="close-modal">${icon("close", 18)}</button>
    </header>
    <div class="modal-body label-form">
      <div class="form-row two-columns">
        <label class="form-field"><span>标签名称</span><input type="text" id="label-name" value="${escapeHtml(label.name || "")}" maxlength="20" placeholder="例如：尺码不符" /></label>
        <label class="form-field"><span>业务分组</span><input type="text" id="label-group" value="${escapeHtml(label.group || "")}" maxlength="20" placeholder="例如：商品规格" /></label>
      </div>
      <label class="form-field">
        <span>命中关键词</span>
        <textarea id="label-keywords" rows="7" placeholder="一行一个关键词，或用逗号分隔" ${isOther ? "disabled" : ""}>${escapeHtml((label.keywords || []).join("\n"))}</textarea>
        <small>${isOther ? "“其他”为差评兜底标签，不支持关键词命中。" : "建议使用买家原文中的稳定表达，避免过于宽泛的词。"}</small>
      </label>
      <label class="inline-checkbox">
        <input type="checkbox" id="label-enabled" ${label.enabled === false ? "" : "checked"} ${isOther ? "disabled" : ""} />
        <span>启用此标签</span>
      </label>
    </div>
    <footer class="modal-footer split-footer">
      ${
        !label.isNew && !isOther
          ? `<button class="danger-text-button" type="button" data-action="delete-label" data-label-id="${escapeHtml(label.id)}">${icon("trash", 14)}删除标签</button>`
          : "<span></span>"
      }
      <div>
        <button class="secondary-button" type="button" data-action="close-modal">取消</button>
        <button class="primary-button" type="button" data-action="save-label">保存标签</button>
      </div>
    </footer>`;
}

function openLabelEditor(labelId) {
  if (state.role !== "admin") return;
  const label =
    labelId === "__new"
      ? {
          id: `custom_${Date.now().toString(36)}`,
          name: "",
          group: "",
          color: "blue",
          keywords: [],
          enabled: true,
          isNew: true
        }
      : { ...state.config.labels.find((item) => item.id === labelId) };
  if (!label) return;
  state.labelDraft = label;
  openModal(labelForm(label), "label-modal");
}

function saveLabelDraft() {
  const draft = state.labelDraft;
  if (!draft) return;
  const name = document.querySelector("#label-name").value.trim();
  if (!name) {
    showToast("请填写标签名称", "error");
    return;
  }
  const keywords =
    draft.id === "other"
      ? []
      : document
          .querySelector("#label-keywords")
          .value.split(/[\n,，]/)
          .map((word) => word.trim())
          .filter(Boolean);
  const updated = {
    ...draft,
    name,
    group: document.querySelector("#label-group").value.trim() || "自定义",
    keywords: [...new Set(keywords)],
    enabled: document.querySelector("#label-enabled").checked
  };
  delete updated.isNew;
  const index = state.config.labels.findIndex((label) => label.id === updated.id);
  if (index === -1) state.config.labels.push(updated);
  else state.config.labels[index] = updated;
  closeModal();
  render();
  showToast("标签已更新，点击“保存配置”后持久生效", "success");
}

function deleteLabel(labelId) {
  if (labelId === "other") return;
  state.config.labels = state.config.labels.filter((label) => label.id !== labelId);
  closeModal();
  render();
  showToast("标签已从当前配置移除，保存后生效", "success");
}

function showToast(message, tone = "default") {
  clearTimeout(state.toastTimer);
  const region = document.querySelector("#toast-region");
  region.innerHTML = `
    <div class="toast ${tone}">
      <span>${tone === "error" ? icon("alertCircle", 17) : tone === "success" ? icon("check", 17) : icon("spark", 17)}</span>
      <p>${escapeHtml(message)}</p>
    </div>`;
  state.toastTimer = setTimeout(() => {
    region.innerHTML = "";
  }, 3400);
}

function setTopLoading(loading) {
  state.loading = loading;
  const progress = document.querySelector("#top-progress");
  progress.hidden = !loading;
}

async function refreshTaskList() {
  const result = await api.tasks();
  state.tasks = result.tasks;
  setShellState();
  document.querySelector("#history-count").textContent = formatNumber(state.tasks.length);
}

async function loadTask(taskId, { announce = false } = {}) {
  if (!taskId) return;
  setTopLoading(true);
  try {
    const { task } = await api.task(taskId);
    state.task = task;
    state.filters = defaultFilters();
    state.reviewSearch = "";
    state.reviewPage = 1;
    closeModal();
    closeDrawer();
    render();
    if (announce) showToast(`已切换到「${task.name}」`, "success");
  } catch (error) {
    showToast(error.message, "error");
  } finally {
    setTopLoading(false);
  }
}

async function initialize() {
  try {
    const [config, tasksResult] = await Promise.all([api.config(), api.tasks()]);
    state.config = config;
    state.tasks = tasksResult.tasks;
    if (state.tasks.length) {
      const { task } = await api.task(state.tasks[0].id);
      state.task = task;
    }
  } catch (error) {
    document.querySelector("#app").innerHTML = `
      <div class="fatal-error">
        ${icon("alertCircle", 28)}
        <h2>应用初始化失败</h2>
        <p>${escapeHtml(error.message)}</p>
        <button class="primary-button" type="button" data-action="reload">${icon("refresh", 16)}重新加载</button>
      </div>`;
    return;
  }
  state.loading = false;
  render();
}

async function handleCsvFile(file) {
  if (!file) return;
  if (!file.name.toLowerCase().endsWith(".csv")) {
    showToast("请选择 CSV 文件", "error");
    return;
  }
  setTopLoading(true);
  try {
    const text = await file.text();
    const validation = validateCsv(text);
    if (validation.validRows.length > 1000) {
      throw new Error("单次最多分析 1,000 条评价，请拆分文件后导入");
    }
    state.importState.fileName = file.name;
    state.importState.validation = validation;
    const defaultName = file.name.replace(/\.csv$/i, "").replaceAll("_", " ");
    if (!state.importState.taskName) {
      state.importState.taskName = `${defaultName || "商品评价"} · 舆情分析`;
    }
    const validIds = new Set(validation.validRows.map((row) => row.id));
    state.importState.images = state.importState.images.map((image) => {
      const candidateId = fileNameWithoutExtension(image.fileName);
      return {
        ...image,
        reviewId: validIds.has(image.reviewId)
          ? image.reviewId
          : validIds.has(candidateId)
            ? candidateId
            : ""
      };
    });
    render();
  } catch (error) {
    showToast(error.message, "error");
  } finally {
    setTopLoading(false);
  }
}

async function handleImageFiles(fileList) {
  const files = [...fileList].filter((file) =>
    ["image/jpeg", "image/png"].includes(file.type)
  );
  if (!files.length) {
    showToast("请选择 JPG 或 PNG 图片", "error");
    return;
  }
  if (state.importState.images.length + files.length > 200) {
    showToast("单批最多上传 200 张图片", "error");
    return;
  }
  state.importState.imageBusy = true;
  render();
  setTopLoading(true);
  const validIds = new Set(
    (state.importState.validation?.validRows || []).map((row) => row.id)
  );
  let successCount = 0;
  for (const file of files) {
    try {
      const dataUrl = await compressImage(file);
      const candidateId = fileNameWithoutExtension(file.name);
      state.importState.images.push({
        id: `img_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        fileName: file.name,
        size: file.size,
        dataUrl,
        reviewId: validIds.has(candidateId) ? candidateId : ""
      });
      successCount += 1;
    } catch (error) {
      showToast(`${file.name}：${error.message}`, "error");
    }
  }
  state.importState.imageBusy = false;
  setTopLoading(false);
  render();
  if (successCount) showToast(`已添加 ${successCount} 张晒图`, "success");
}

function setAnalysisProgress(percent, activeStep = 1) {
  document.querySelector("#analysis-progress-bar").style.width = `${percent}%`;
  document.querySelectorAll("#analysis-steps span").forEach((element, index) => {
    element.classList.toggle("done", index < activeStep);
    element.classList.toggle("active", index === activeStep);
  });
}

function showAnalysisOverlay(show) {
  const overlay = document.querySelector("#analysis-overlay");
  overlay.hidden = !show;
  if (!show) {
    clearInterval(state.analysisTimer);
    state.analysisTimer = null;
    setAnalysisProgress(0, 0);
  }
}

async function startAnalysis() {
  const imported = state.importState;
  if (!imported.validation?.validRows.length) {
    showToast("请先导入有效评价", "error");
    return;
  }
  if (!imported.taskName.trim()) {
    showToast("请填写任务名称", "error");
    return;
  }
  const boundImages = imported.images.filter((image) => image.reviewId);
  const rows = imported.validation.validRows.map((row) => ({
    ...row,
    hasImage: row.hasImage || boundImages.some((image) => image.reviewId === row.id)
  }));
  const images = boundImages.map((image) => ({
    reviewId: image.reviewId,
    fileName: image.fileName,
    dataUrl: image.dataUrl
  }));

  showAnalysisOverlay(true);
  let progress = 8;
  let step = 0;
  setAnalysisProgress(progress, step);
  state.analysisTimer = setInterval(() => {
    progress = Math.min(92, progress + Math.max(2, (94 - progress) * 0.12));
    step = progress > 76 ? 3 : progress > 48 ? 2 : progress > 22 ? 1 : 0;
    setAnalysisProgress(progress, step);
  }, 520);

  try {
    const result = await api.analyze({
      name: imported.taskName.trim(),
      rows,
      images,
      useModel: imported.useModel && Boolean(state.config.runtime.aiEnabled),
      source: "csv"
    });
    setAnalysisProgress(100, 4);
    await refreshTaskList();
    const { task } = await api.task(result.task.id);
    state.task = task;
    state.importState = defaultImportState();
    state.view = "dashboard";
    state.filters = defaultFilters();
    render();
    showAnalysisOverlay(false);
    showToast(
      result.engine === "multimodal-model"
        ? "多模态分析完成，已生成舆情看板"
        : "分析完成，已使用本地规则引擎生成结果",
      "success"
    );
  } catch (error) {
    showAnalysisOverlay(false);
    showToast(error.message, "error");
  }
}

async function saveConfig() {
  if (state.role !== "admin") {
    showToast("运营用户无权修改标签与阈值", "error");
    return;
  }
  setTopLoading(true);
  try {
    const config = await api.saveConfig({
      labels: state.config.labels,
      thresholds: state.config.thresholds
    });
    state.config = { ...state.config, ...config };
    render();
    showToast("标签体系与阈值已保存", "success");
  } catch (error) {
    showToast(error.message, "error");
  } finally {
    setTopLoading(false);
  }
}

function clearFilters() {
  state.filters = defaultFilters();
  state.reviewPage = 1;
  state.reviewSearch = "";
  render();
}

function updateFilter(name, value) {
  state.filters[name] = value;
  state.reviewPage = 1;
  render();
}

async function switchRole(role) {
  if (role === state.role) {
    closeModal();
    return;
  }
  setRole(role);
  state.role = role;
  state.task = null;
  state.tasks = [];
  setTopLoading(true);
  closeModal();
  try {
    const [config, tasksResult] = await Promise.all([api.config(), api.tasks()]);
    state.config = config;
    state.tasks = tasksResult.tasks;
    if (state.tasks.length) {
      state.task = (await api.task(state.tasks[0].id)).task;
      state.view = "dashboard";
    } else {
      state.view = "import";
      showToast(
        role === "operator"
          ? "当前运营用户还没有任务，可导入自己的评价数据"
          : "当前没有可查看的任务",
        "default"
      );
    }
    render();
  } catch (error) {
    showToast(error.message, "error");
  } finally {
    setTopLoading(false);
  }
}

async function rerunTask(taskId) {
  setTopLoading(true);
  try {
    const result = await api.rerun(taskId);
    await refreshTaskList();
    state.task = (await api.task(result.task.id)).task;
    state.view = "dashboard";
    state.filters = defaultFilters();
    render();
    showToast("已按当前标签与阈值完成复跑", "success");
  } catch (error) {
    showToast(error.message, "error");
  } finally {
    setTopLoading(false);
  }
}

async function deleteTask(taskId) {
  const task = state.tasks.find((item) => item.id === taskId);
  if (!task) return;
  const confirmed = window.confirm(
    `将彻底删除任务「${task.name}」及其中的评价、晒图和简报数据，无法恢复。确定继续吗？`
  );
  if (!confirmed) return;
  setTopLoading(true);
  try {
    await api.deleteTask(taskId);
    await refreshTaskList();
    if (state.task?.id === taskId) {
      state.task = state.tasks.length ? (await api.task(state.tasks[0].id)).task : null;
    }
    render();
    showToast("任务数据已彻底删除", "success");
  } catch (error) {
    showToast(error.message, "error");
  } finally {
    setTopLoading(false);
  }
}

const rerenderSearch = debounce(() => {
  const active = document.activeElement;
  const selector = active?.dataset?.action;
  const selectionStart =
    typeof active?.selectionStart === "number" ? active.selectionStart : null;
  render();
  if (selector) {
    const next = document.querySelector(`[data-action="${selector}"]`);
    if (next) {
      next.focus();
      if (selectionStart !== null && typeof next.setSelectionRange === "function") {
        next.setSelectionRange(selectionStart, selectionStart);
      }
    }
  }
}, 220);

function navigate(view) {
  state.view = view;
  closeModal();
  closeDrawer();
  document.querySelector("#sidebar").classList.remove("mobile-open");
  render();
  document.querySelector("#app").focus({ preventScroll: true });
  window.scrollTo({ top: 0, behavior: "smooth" });
}

async function actionHandler(action, target) {
  switch (action) {
    case "reload":
      await initialize();
      break;
    case "toggle-sidebar":
      document.querySelector("#sidebar").classList.toggle("mobile-open");
      break;
    case "go-import":
      navigate("import");
      break;
    case "go-brief":
      navigate("brief");
      break;
    case "download-template":
      downloadText("商品评价导入模板.csv", makeCsvTemplate(), "text/csv;charset=utf-8");
      showToast("标准 CSV 模板已下载", "success");
      break;
    case "download-anomalies":
      if (state.importState.validation?.anomalies.length) {
        downloadText(
          "评价导入异常明细.csv",
          anomaliesToCsv(state.importState.validation.anomalies),
          "text/csv;charset=utf-8"
        );
      }
      break;
    case "start-analysis":
      await startAnalysis();
      break;
    case "remove-image": {
      const id = target.dataset.imageId;
      state.importState.images = state.importState.images.filter((image) => image.id !== id);
      render();
      break;
    }
    case "single-image-check": {
      const image = state.importState.images.find((item) => item.id === target.dataset.imageId);
      if (!image) break;
      setTopLoading(true);
      try {
        const result = await api.recognizeImage({
          fileName: image.fileName,
          dataUrl: image.dataUrl
        });
        image.recognition = result.image;
        render();
        showToast("单图识别完成；未绑定评价的图片不会计入统计", "success");
      } catch (error) {
        showToast(error.message, "error");
      } finally {
        setTopLoading(false);
      }
      break;
    }
    case "clear-filters":
      clearFilters();
      break;
    case "clear-keyword":
      state.filters.keyword = "all";
      state.reviewPage = 1;
      render();
      break;
    case "chart-mode":
      state.chartMode = target.dataset.mode;
      render();
      break;
    case "keyword-mode":
      state.keywordMode = target.dataset.mode;
      render();
      break;
    case "filter-keyword":
      state.filters.keyword = target.dataset.keyword;
      state.filters.sentiment = "negative";
      state.reviewPage = 1;
      render();
      break;
    case "filter-sku":
      state.filters.sku = target.dataset.sku;
      state.reviewPage = 1;
      render();
      break;
    case "filter-high-risk": {
      const top = state.task.summary.skuStats[0];
      if (top) {
        state.filters.sku = top.sku;
        render();
      }
      break;
    }
    case "page-prev":
      state.reviewPage = Math.max(1, state.reviewPage - 1);
      render();
      break;
    case "page-next":
      state.reviewPage += 1;
      render();
      break;
    case "open-review":
      openReview(target.dataset.reviewId);
      break;
    case "close-drawer":
      closeDrawer();
      break;
    case "close-modal":
      closeModal();
      break;
    case "task-switcher":
      openTaskSwitcher();
      break;
    case "switch-role":
      openRoleSwitcher();
      break;
    case "choose-role":
      await switchRole(target.dataset.role);
      break;
    case "load-task":
      await loadTask(target.dataset.taskId);
      break;
    case "export-markdown":
      downloadMarkdown(state.task);
      showToast("Markdown 简报已下载", "success");
      break;
    case "export-word":
      downloadWord(state.task);
      showToast("Word 简报已下载", "success");
      break;
    case "export-task": {
      const task = state.tasks.find((item) => item.id === target.dataset.taskId);
      if (task) {
        downloadMarkdown(task);
        showToast("Markdown 简报已下载", "success");
      }
      break;
    }
    case "rerun-task":
      await rerunTask(target.dataset.taskId);
      break;
    case "delete-task":
      await deleteTask(target.dataset.taskId);
      break;
    case "add-label":
      openLabelEditor("__new");
      break;
    case "edit-label":
      openLabelEditor(target.dataset.labelId);
      break;
    case "save-label":
      saveLabelDraft();
      break;
    case "delete-label":
      deleteLabel(target.dataset.labelId);
      break;
    case "save-config":
      await saveConfig();
      break;
    case "workspace":
      showToast("当前为本地演示空间，可在历史任务中切换分析批次", "default");
      break;
    case "notifications":
      showToast("暂无新的风险通知；差评突增会展示在趋势看板", "default");
      break;
    default:
      break;
  }
}

document.addEventListener("click", async (event) => {
  const viewButton = event.target.closest("[data-view]");
  if (viewButton) {
    navigate(viewButton.dataset.view);
    return;
  }
  const actionTarget = event.target.closest("[data-action]");
  if (actionTarget) {
    event.preventDefault();
    await actionHandler(actionTarget.dataset.action, actionTarget);
  }
});

document.addEventListener("change", async (event) => {
  const target = event.target;
  if (target.matches("[data-filter]")) {
    updateFilter(target.dataset.filter, target.value);
    return;
  }
  if (target.matches("[data-file-input='csv']")) {
    await handleCsvFile(target.files?.[0]);
    return;
  }
  if (target.matches("[data-file-input='images']")) {
    await handleImageFiles(target.files || []);
    return;
  }
  if (target.matches("[data-import-field]")) {
    const field = target.dataset.importField;
    state.importState[field] = target.type === "checkbox" ? target.checked : target.value;
    if (field === "taskName") {
      const button = document.querySelector('[data-action="start-analysis"]');
      if (button) {
        button.disabled =
          !state.importState.validation?.validRows.length ||
          !state.importState.taskName.trim();
      }
    }
    return;
  }
  if (target.matches("[data-config-threshold]")) {
    state.config.thresholds[target.dataset.configThreshold] = Number(target.value);
  }
});

document.addEventListener("input", (event) => {
  const target = event.target;
  if (target.matches("[data-action='review-search']")) {
    state.reviewSearch = target.value;
    state.reviewPage = 1;
    rerenderSearch();
    return;
  }
  if (target.matches("[data-action='history-search']")) {
    state.historySearch = target.value;
    rerenderSearch();
    return;
  }
  if (target.matches("[data-action='map-image']")) {
    const image = state.importState.images.find((item) => item.id === target.dataset.imageId);
    if (!image) return;
    const validId = state.importState.validation?.validRows.some(
      (row) => row.id === target.value.trim()
    );
    if (validId) {
      image.reviewId = target.value.trim();
      render();
      showToast(`图片已绑定到 ${image.reviewId}`, "success");
    }
  }
});

document.addEventListener("dragover", (event) => {
  const zone = event.target.closest("[data-dropzone]");
  if (!zone) return;
  event.preventDefault();
  zone.classList.add("drag-over");
});

document.addEventListener("dragleave", (event) => {
  const zone = event.target.closest("[data-dropzone]");
  if (zone) zone.classList.remove("drag-over");
});

document.addEventListener("drop", async (event) => {
  const zone = event.target.closest("[data-dropzone]");
  if (!zone) return;
  event.preventDefault();
  zone.classList.remove("drag-over");
  const files = event.dataTransfer?.files;
  if (!files?.length) return;
  if (zone.dataset.dropzone === "csv") await handleCsvFile(files[0]);
  else await handleImageFiles(files);
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    if (state.modal) closeModal();
    else if (state.drawer) closeDrawer();
  }
});

renderStaticIcons();
initialize();
