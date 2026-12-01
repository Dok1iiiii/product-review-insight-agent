import { escapeHtml, formatNumber } from "./utils.js";

const CHART_COLORS = ["#3d6f9f", "#6e8fae", "#91a6b9", "#b4c0ca", "#cdd4da", "#a6abb2"];

export function donutChart(items, centerValue, centerLabel) {
  const filtered = items.slice(0, 6);
  const total = filtered.reduce((sum, item) => sum + item.count, 0);
  const radius = 62;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;
  const arcs = filtered
    .map((item, index) => {
      const length = total ? (item.count / total) * circumference : 0;
      const arc = `<circle cx="88" cy="88" r="${radius}" fill="none" stroke="${CHART_COLORS[index]}" stroke-width="18" stroke-dasharray="${length} ${circumference - length}" stroke-dashoffset="${-offset}" transform="rotate(-90 88 88)"></circle>`;
      offset += length;
      return arc;
    })
    .join("");
  const fallback = total
    ? ""
    : '<circle cx="88" cy="88" r="62" fill="none" stroke="#e5e9ed" stroke-width="18"></circle>';
  return `
    <svg class="donut-svg" viewBox="0 0 176 176" role="img" aria-label="问题分布环形图">
      ${fallback}
      ${arcs}
      <text x="88" y="82" text-anchor="middle" class="donut-value">${escapeHtml(centerValue)}</text>
      <text x="88" y="105" text-anchor="middle" class="donut-label">${escapeHtml(centerLabel)}</text>
    </svg>
    <div class="donut-legend">
      ${filtered
        .map(
          (item, index) => `
          <div class="legend-row">
            <span class="legend-name"><i style="background:${CHART_COLORS[index]}"></i>${escapeHtml(item.name)}</span>
            <span class="legend-value">${item.ratio}%</span>
          </div>`
        )
        .join("") || '<div class="chart-empty">当前筛选范围暂无问题标签</div>'}
    </div>`;
}

export function issueBarChart(items) {
  const max = Math.max(1, ...items.map((item) => item.count));
  return `
    <div class="bar-chart">
      ${
        items
          .slice(0, 6)
          .map(
            (item) => `
          <div class="bar-chart-row">
            <div class="bar-chart-top">
              <span>${escapeHtml(item.name)}</span>
              <strong>${formatNumber(item.count)}</strong>
            </div>
            <div class="bar-track"><i style="width:${Math.max(4, (item.count / max) * 100)}%"></i></div>
          </div>`
          )
          .join("") || '<div class="chart-empty">当前筛选范围暂无问题标签</div>'
      }
    </div>`;
}

export function keywordBars(items) {
  const max = Math.max(1, ...items.map((item) => item.count));
  return `
    <div class="keyword-bars">
      ${
        items
          .map(
            (item, index) => `
          <button class="keyword-row" data-action="filter-keyword" data-keyword="${escapeHtml(item.word)}" title="查看包含“${escapeHtml(item.word)}”的评价">
            <span class="keyword-rank">${String(index + 1).padStart(2, "0")}</span>
            <span class="keyword-name">${escapeHtml(item.word)}</span>
            <span class="keyword-track"><i style="width:${Math.max(5, (item.count / max) * 100)}%"></i></span>
            <strong>${item.count}</strong>
          </button>`
          )
          .join("") || '<div class="chart-empty">当前筛选范围暂无负面关键词</div>'
      }
    </div>`;
}

export function wordCloud(items) {
  const sizes = [30, 27, 24, 22, 20, 18, 17, 16, 15, 14];
  return `
    <div class="word-cloud">
      ${
        items
          .map(
            (item, index) =>
              `<button data-action="filter-keyword" data-keyword="${escapeHtml(item.word)}" style="font-size:${sizes[index] || 14}px;opacity:${1 - index * 0.045}">${escapeHtml(item.word)}<sup>${item.count}</sup></button>`
          )
          .join("") || '<div class="chart-empty">当前筛选范围暂无负面关键词</div>'
      }
    </div>`;
}

export function lineChart(points) {
  if (!points.length) {
    return '<div class="chart-empty tall">当前筛选范围暂无趋势数据</div>';
  }
  const width = 620;
  const height = 205;
  const padding = { left: 28, right: 20, top: 22, bottom: 34 };
  const plotWidth = width - padding.left - padding.right;
  const plotHeight = height - padding.top - padding.bottom;
  const max = Math.max(3, ...points.map((point) => point.count));
  const minTime = new Date(`${points[0].date}T00:00:00`).getTime();
  const maxTime = new Date(`${points.at(-1).date}T00:00:00`).getTime();
  const span = Math.max(1, maxTime - minTime);
  const coords = points.map((point) => {
    const time = new Date(`${point.date}T00:00:00`).getTime();
    return {
      ...point,
      x: padding.left + ((time - minTime) / span) * plotWidth,
      y: padding.top + (1 - point.count / max) * plotHeight
    };
  });
  const polyline = coords.map((point) => `${point.x},${point.y}`).join(" ");
  const areaPath = `M ${coords[0].x} ${height - padding.bottom} L ${coords
    .map((point) => `${point.x} ${point.y}`)
    .join(" L ")} L ${coords.at(-1).x} ${height - padding.bottom} Z`;
  const yTicks = [0, Math.round(max / 2), max];
  const anomalies = coords.filter((point) => point.anomaly);
  return `
    <svg class="line-chart" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" role="img" aria-label="差评趋势折线图">
      <defs>
        <clipPath id="trendClip"><rect x="${padding.left}" y="${padding.top}" width="${plotWidth}" height="${plotHeight}"></rect></clipPath>
      </defs>
      ${yTicks
        .map((tick) => {
          const y = padding.top + (1 - tick / max) * plotHeight;
          return `<line x1="${padding.left}" y1="${y}" x2="${width - padding.right}" y2="${y}" class="grid-line"></line>
          <text x="${padding.left - 8}" y="${y + 4}" text-anchor="end" class="axis-label">${tick}</text>`;
        })
        .join("")}
      <path d="${areaPath}" class="trend-area"></path>
      <polyline points="${polyline}" class="trend-line"></polyline>
      <g clip-path="url(#trendClip)">
        ${coords
          .map(
            (point) =>
              `<circle cx="${point.x}" cy="${point.y}" r="${point.anomaly ? 5 : 2.5}" class="${point.anomaly ? "trend-anomaly" : "trend-dot"}"><title>${escapeHtml(point.date)}：${point.count} 条差评</title></circle>`
          )
          .join("")}
      </g>
      <text x="${padding.left}" y="${height - 8}" class="axis-date">${escapeHtml(points[0].date.slice(5))}</text>
      <text x="${width - padding.right}" y="${height - 8}" text-anchor="end" class="axis-date">${escapeHtml(points.at(-1).date.slice(5))}</text>
      ${
        anomalies.length
          ? `<g class="anomaly-label"><rect x="${Math.min(width - 112, Math.max(30, anomalies.at(-1).x - 52))}" y="8" width="106" height="24" rx="12"></rect><text x="${Math.min(width - 59, Math.max(83, anomalies.at(-1).x + 1))}" y="24" text-anchor="middle">检测到突增区间</text></g>`
          : ""
      }
    </svg>`;
}

export function miniSparkline(points, tone = "blue") {
  if (!points?.length) return "";
  const values = points.slice(-8).map((point) => point.count);
  const max = Math.max(1, ...values);
  const width = 74;
  const height = 28;
  const coords = values
    .map((value, index) => {
      const x = values.length === 1 ? 0 : (index / (values.length - 1)) * width;
      const y = height - 3 - (value / max) * (height - 7);
      return `${x},${y}`;
    })
    .join(" ");
  return `<svg class="mini-spark ${tone}" viewBox="0 0 ${width} ${height}" aria-hidden="true"><polyline points="${coords}"></polyline></svg>`;
}

export function meter(value, tone = "blue") {
  return `<span class="meter"><i class="${tone}" style="width:${Math.min(100, Math.max(0, value))}%"></i></span>`;
}
