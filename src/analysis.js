import {
  DEFAULT_THRESHOLDS,
  IMAGE_DEFECTS,
  KEYWORD_LEXICON,
  NEGATIVE_WORDS,
  POSITIVE_WORDS
} from "./labels.js";

const DAY_MS = 24 * 60 * 60 * 1000;

function cleanText(value = "") {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function countOccurrences(text, term) {
  if (!term) return 0;
  let count = 0;
  let cursor = 0;
  while (cursor < text.length) {
    const index = text.indexOf(term, cursor);
    if (index === -1) break;
    count += 1;
    cursor = index + term.length;
  }
  return count;
}

function matchLabels(content, labels) {
  const matches = [];
  for (const label of labels) {
    if (label.enabled === false || label.id === "other") continue;
    const packagingOnlyDamage =
      label.id === "quality" &&
      /(外包装|快递盒|盒子|包装)[^，。]{0,10}(破|压|裂|坏)/.test(content) &&
      !/(面料|衣服|商品|杯|材质|边缘|袖口|裤|鞋)[^，。]{0,10}(破|压|裂|坏)/.test(
        content
      );
    const matchedTexts = packagingOnlyDamage
      ? []
      : (label.keywords || []).filter((keyword) => content.includes(keyword));
    if (matchedTexts.length) {
      matches.push({
        id: label.id,
        name: label.name,
        matchedTexts
      });
    }
  }
  return matches.slice(0, 3);
}

function extractKeywords(content) {
  const found = [];
  for (const [canonical, variants] of Object.entries(KEYWORD_LEXICON)) {
    const occurrences = variants.reduce(
      (total, variant) => total + countOccurrences(content, variant),
      0
    );
    if (occurrences > 0) found.push({ word: canonical, count: occurrences });
  }

  const seen = new Set();
  return found
    .filter(({ word }) => {
      if (seen.has(word)) return false;
      seen.add(word);
      return true;
    })
    .sort((a, b) => b.count - a.count || a.word.localeCompare(b.word, "zh-CN"))
    .slice(0, 5);
}

function inferSentiment(content, rating, tags) {
  const positiveHits = POSITIVE_WORDS.filter((word) => content.includes(word)).length;
  const negativeHits = NEGATIVE_WORDS.filter((word) => content.includes(word)).length;
  const issueHits = tags.reduce((sum, tag) => sum + tag.matchedTexts.length, 0);
  const hasContrast = /但是|不过|可惜|唯一|就是/.test(content);

  if (rating <= 2) return "negative";
  if (rating === 3 && (issueHits > 0 || negativeHits > 0)) return "negative";
  if (rating >= 4 && issueHits > 0 && hasContrast && issueHits + negativeHits > positiveHits) {
    return "neutral";
  }
  if (rating >= 4 || positiveHits > issueHits + negativeHits) return "positive";
  if (issueHits > 0 || negativeHits > positiveHits) return "negative";
  return "neutral";
}

function normalizeImage(row, imageMap) {
  const image = imageMap.get(row.id) || null;
  if (!image && row.hasImage === false) return null;

  const fileName = cleanText(image?.fileName || row.imageFileName || "");
  const preset = cleanText(image?.preset || row.imagePreset || "");
  const ai = image?.aiResult || null;
  let defect = preset || ai?.defect || "无法判定";
  let confidence = Number(
    ai?.confidence || (preset ? (preset === "无法判定" ? 0.61 : 0.92) : 0.58)
  );
  let evidence = cleanText(ai?.evidence || "当前使用本地规则引擎，需人工核对原图。");

  const lowerName = fileName.toLowerCase();
  const nameRules = [
    { pattern: /破损|开裂|crack|broken/i, value: "破损开裂", score: 0.9 },
    { pattern: /划痕|污渍|scratch|stain/i, value: "划痕污渍", score: 0.86 },
    { pattern: /做工|缝线|线头|stitch/i, value: "做工瑕疵", score: 0.82 },
    { pattern: /包装|packaging|box/i, value: "包装损坏", score: 0.9 },
    { pattern: /错发|wrong/i, value: "错发商品", score: 0.94 },
    { pattern: /完好|正常|good|normal/i, value: "无明显瑕疵", score: 0.91 }
  ];

  if (!ai && !preset) {
    const matched = nameRules.find((rule) => rule.pattern.test(lowerName));
    if (matched) {
      defect = matched.value;
      confidence = matched.score;
      evidence = `文件名“${fileName}”命中${matched.value}识别线索。`;
    }
  } else if (ai) {
    evidence = ai.evidence || "多模态模型返回的识别结论。";
  } else {
    evidence = `示例图片标注：${defect}。`;
  }

  if (!IMAGE_DEFECTS.includes(defect)) defect = "无法判定";
  const reviewThreshold =
    Number(image?.reviewThreshold) || DEFAULT_THRESHOLDS.imageReviewConfidence;
  const needsReview = defect === "无法判定" || confidence < reviewThreshold;

  return {
    fileName: fileName || `评价-${row.id}.jpg`,
    dataUrl: image?.dataUrl || row.imageDataUrl || "",
    defect,
    confidence,
    needsReview,
    counted: !needsReview && defect !== "无明显瑕疵",
    evidence,
    source: ai ? "multimodal-model" : "local-rule"
  };
}

export function recognizeStandaloneImage({ fileName = "", dataUrl = "" }, thresholds = DEFAULT_THRESHOLDS) {
  const rules = [
    { pattern: /破损|开裂|crack|broken/i, value: "破损开裂", score: 0.9 },
    { pattern: /划痕|污渍|scratch|stain/i, value: "划痕污渍", score: 0.86 },
    { pattern: /做工|缝线|线头|stitch/i, value: "做工瑕疵", score: 0.82 },
    { pattern: /包装|packaging|box/i, value: "包装损坏", score: 0.9 },
    { pattern: /错发|wrong/i, value: "错发商品", score: 0.94 },
    { pattern: /完好|正常|good|normal/i, value: "无明显瑕疵", score: 0.91 }
  ];
  const matched = rules.find((rule) => rule.pattern.test(fileName));
  const defect = matched?.value || "无法判定";
  const confidence = matched?.score || 0.58;
  const reviewThreshold =
    Number(thresholds.imageReviewConfidence) || DEFAULT_THRESHOLDS.imageReviewConfidence;
  return {
    fileName: fileName || "未命名图片",
    dataUrl,
    defect,
    confidence,
    needsReview: defect === "无法判定" || confidence < reviewThreshold,
    counted: false,
    evidence: matched
      ? `文件名“${fileName}”命中${defect}识别线索。`
      : "未绑定评价 ID 且本地规则无法判断图片内容，已标记人工复核。",
    source: "local-rule"
  };
}

function makeReason(sentiment, tags) {
  if (sentiment === "negative") {
    const names = tags.length ? tags.map((tag) => tag.name).join("、") : "其他";
    return `原文主要反馈${names}，结合评分与措辞判为差评，结论可回指原评论。`;
  }
  if (sentiment === "neutral") {
    return "评价中正负信息并存，按主诉强度判为中性，建议结合原图进一步核对。";
  }
  return "评分与措辞整体正向，未检出明确负面问题。";
}

function normalizeRow(row, labels, index, imageMap) {
  const id = cleanText(row.id || row.reviewId || `ROW-${index + 1}`);
  const content = cleanText(row.content || row.reviewContent);
  const parsedRating = Number(row.rating);
  const rating = Number.isFinite(parsedRating)
    ? Math.min(5, Math.max(1, parsedRating))
    : 3;
  const tags = matchLabels(content, labels);
  const sentiment = inferSentiment(content, rating, tags);
  const keywords = sentiment === "negative" ? extractKeywords(content) : [];
  const finalTags =
    sentiment === "positive"
      ? []
      : tags.length > 0
      ? tags
      : sentiment === "negative"
        ? [{ id: "other", name: "其他", matchedTexts: [] }]
        : [];
  const image = normalizeImage(row, imageMap);

  return {
    id,
    content,
    rating,
    date: cleanText(row.date || row.reviewDate),
    nickname: cleanText(row.nickname || "匿名买家"),
    sku: cleanText(row.sku || "未填写 SKU"),
    category: cleanText(row.category || "未分类"),
    hasImage: Boolean(image),
    sentiment,
    tags: finalTags,
    keywords,
    image,
    aiReason: cleanText(row.aiReason) || makeReason(sentiment, finalTags)
  };
}

function percent(part, total) {
  return total ? Math.round((part / total) * 1000) / 10 : 0;
}

function buildIssueStats(reviews) {
  const negatives = reviews.filter((review) => review.sentiment === "negative");
  const map = new Map();
  for (const review of negatives) {
    for (const tag of review.tags) {
      const current = map.get(tag.id) || {
        id: tag.id,
        name: tag.name,
        count: 0,
        evidence: []
      };
      current.count += 1;
      if (current.evidence.length < 3 && review.content) current.evidence.push(review.content);
      map.set(tag.id, current);
    }
  }
  return [...map.values()]
    .map((item) => ({
      ...item,
      ratio: percent(item.count, negatives.length)
    }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "zh-CN"));
}

function buildKeywordStats(reviews) {
  const map = new Map();
  for (const review of reviews) {
    if (review.sentiment !== "negative") continue;
    for (const keyword of review.keywords) {
      map.set(keyword.word, (map.get(keyword.word) || 0) + keyword.count);
    }
  }
  return [...map.entries()]
    .map(([word, count]) => ({ word, count }))
    .sort((a, b) => b.count - a.count || a.word.localeCompare(b.word, "zh-CN"))
    .slice(0, 10);
}

function buildSkuStats(reviews) {
  const groups = new Map();
  for (const review of reviews) {
    const entry = groups.get(review.sku) || {
      sku: review.sku,
      total: 0,
      negatives: 0,
      tags: new Map()
    };
    entry.total += 1;
    if (review.sentiment === "negative") {
      entry.negatives += 1;
      for (const tag of review.tags) {
        entry.tags.set(tag.name, (entry.tags.get(tag.name) || 0) + 1);
      }
    }
    groups.set(review.sku, entry);
  }

  return [...groups.values()]
    .map((entry) => ({
      sku: entry.sku,
      total: entry.total,
      negatives: entry.negatives,
      negativeRate: percent(entry.negatives, entry.total),
      topIssues: [...entry.tags.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([name, count]) => ({ name, count }))
    }))
    .sort((a, b) => b.negativeRate - a.negativeRate);
}

function buildTrend(reviews, anomalyMultiplier) {
  const counts = new Map();
  for (const review of reviews) {
    if (review.sentiment !== "negative" || !review.date) continue;
    counts.set(review.date, (counts.get(review.date) || 0) + 1);
  }
  const points = [...counts.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, count]) => ({ date, count, anomaly: false }));

  for (let index = 1; index < points.length; index += 1) {
    const window = points.slice(Math.max(0, index - 5), index);
    if (!window.length) continue;
    const average = window.reduce((sum, point) => sum + point.count, 0) / window.length;
    points[index].anomaly =
      points[index].count >= 3 && points[index].count > average * anomalyMultiplier;
  }
  return points;
}

function buildImageStats(reviews) {
  const images = reviews
    .map((review) => review.image)
    .filter(Boolean)
    .filter((image) => !image.needsReview && image.defect !== "无明显瑕疵");
  const counts = new Map();
  for (const image of images) {
    counts.set(image.defect, (counts.get(image.defect) || 0) + 1);
  }
  const totalImages = reviews.filter((review) => review.image).length;
  const pending = reviews.filter((review) => review.image?.needsReview).length;
  return {
    total: totalImages,
    analyzed: totalImages - pending,
    pending,
    defects: [...counts.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
  };
}

const ROOT_CAUSES = {
  logistics: "仓内出库节奏与承运商时效波动叠加，导致同一批次评价集中出现等待焦虑。",
  quality: "来料批次与成品质检标准存在波动，部分商品在使用或首次清洗后暴露耐用性问题。",
  size: "详情页尺码信息与实际版型存在认知差，用户主要依据日常码数下单。",
  color: "商品主图在显示设备上的呈现与实际面料色差较大，缺少自然光实拍提示。",
  packaging: "外箱抗压等级与运输堆叠场景不匹配，运输末端保护不足。",
  service: "高峰时段客服排队与售后回访机制不完整，用户无法及时获得确定答复。",
  value: "价格解释与材质价值锚点不清，用户收货后对实际感受与价格预期不一致。",
  other: "负面反馈尚未形成稳定问题簇，需要结合原文进一步人工归类。"
};

const ACTION_MAP = {
  logistics: {
    title: "物流差",
    qualityControl: "抽盘近 14 天出库时效，按 SKU 标记延迟批次并对超时订单主动通知。",
    operations: "详情页补充预计发货窗口，客服话术统一为可查询的具体节点。",
    afterSales: "对超时 48 小时未更新轨迹的订单建立自动回访清单。"
  },
  quality: {
    title: "质量问题",
    qualityControl: "暂停涉事批次抽检放行，增加首次洗涤、拉力与表面耐磨测试。",
    operations: "在主图与详情页明确材质与护理方式，降低使用预期偏差。",
    afterSales: "对已出现起球、开线等证据的订单提供优先换货，不做二次检测拖延。"
  },
  size: {
    title: "尺寸不符",
    qualityControl: "抽取最近批次实际尺寸与版型，复核尺码表及公差。",
    operations: "补充身高体重与试穿码建议，增加关键部位平铺尺寸图。",
    afterSales: "按问题评论建立换码优先队列，并记录用户实际体型信息。"
  },
  color: {
    title: "色差",
    qualityControl: "在同一光源下重拍主图，建立面料色卡与批次色差验收标准。",
    operations: "在主图增加自然光、室内光对照说明，避免高饱和处理。",
    afterSales: "对明显色差争议先核对拍摄条件，再提供换款或退货方案。"
  },
  packaging: {
    title: "包装破损",
    qualityControl: "升级外箱边压与缓冲材料，执行跌落和堆码抽测。",
    operations: "在高风险区域详情页提示签收检查，减少异常件争议。",
    afterSales: "破损照片可自动进入待复核队列，无需用户重复描述。"
  },
  service: {
    title: "服务问题",
    qualityControl: "将首响时长与一次解决率纳入客服班组看板。",
    operations: "建立售后进度查询入口，主动同步退款与补发节点。",
    afterSales: "按问题标签分流工单，超过两轮未解决自动升级主管。"
  },
  value: {
    title: "性价比",
    qualityControl: "复核商品实际体验与价值卖点，优先提升高频触点品质。",
    operations: "详情页用材质、工艺和耐用测试支撑价格锚点。",
    afterSales: "对高意向差评邀请补充体验，形成可验证的改进闭环。"
  },
  other: {
    title: "其他问题",
    qualityControl: "抽取问题原文进行人工二次归类，确认是否需要更新标签词库。",
    operations: "按周复盘未归类评价，补充业务可执行的标签与规则。",
    afterSales: "对大段描述类评价优先人工回访，确认是否存在集中诱因。"
  }
};

function buildRootCauses(reviews, thresholdSettings) {
  const negatives = reviews.filter((review) => review.sentiment === "negative");
  const grouping = new Map();
  for (const review of negatives) {
    for (const tag of review.tags) {
      const group = grouping.get(tag.id) || {
        id: tag.id,
        name: tag.name,
        count: 0,
        evidence: []
      };
      group.count += 1;
      if (group.evidence.length < 3) {
        group.evidence.push({
          reviewId: review.id,
          content: review.content,
          sku: review.sku,
          date: review.date
        });
      }
      grouping.set(tag.id, group);
    }
  }

  return [...grouping.values()]
    .filter(
      (group) =>
        group.count >= thresholdSettings.rootCauseMinSamples ||
        (negatives.length > 0 &&
          group.count / negatives.length >= thresholdSettings.rootCauseMinRatio)
    )
    .map((group) => ({
      ...group,
      ratio: percent(group.count, negatives.length),
      rootCause: ROOT_CAUSES[group.id] || ROOT_CAUSES.other
    }))
    .sort((a, b) => b.count - a.count);
}

function buildSuggestions(issueStats) {
  return issueStats.slice(0, 3).flatMap((issue, index) => {
    const action = ACTION_MAP[issue.id] || ACTION_MAP.other;
    const priority = index === 0 ? "P0" : index === 1 ? "P1" : "P2";
    return [
      {
        issueId: issue.id,
        line: "品控",
        title: `${action.title}专项抽检`,
        action: action.qualityControl,
        priority
      },
      {
        issueId: issue.id,
        line: "运营",
        title: `${action.title}信息优化`,
        action: action.operations,
        priority
      },
      {
        issueId: issue.id,
        line: "售后",
        title: `${action.title}响应闭环`,
        action: action.afterSales,
        priority
      }
    ];
  });
}

export function summarizeReviews(reviews, thresholds = DEFAULT_THRESHOLDS) {
  const total = reviews.length;
  const positive = reviews.filter((review) => review.sentiment === "positive").length;
  const neutral = reviews.filter((review) => review.sentiment === "neutral").length;
  const negative = reviews.filter((review) => review.sentiment === "negative").length;
  const imageReviews = reviews.filter((review) => review.image);
  const issueStats = buildIssueStats(reviews);
  const keywordStats = buildKeywordStats(reviews);
  const skuStats = buildSkuStats(reviews);
  const trend = buildTrend(
    reviews,
    Number(thresholds.trendAnomalyMultiplier) || DEFAULT_THRESHOLDS.trendAnomalyMultiplier
  );
  const imageStats = buildImageStats(reviews);
  const rootCauses = buildRootCauses(reviews, {
    ...DEFAULT_THRESHOLDS,
    ...thresholds
  });

  return {
    total,
    positive,
    neutral,
    negative,
    positiveRate: percent(positive, total),
    negativeRate: percent(negative, total),
    imageCount: imageReviews.length,
    imageRate: percent(imageReviews.length, total),
    pendingImageCount: imageStats.pending,
    issueStats,
    keywordStats,
    skuStats,
    trend,
    imageStats,
    rootCauses,
    suggestions: buildSuggestions(issueStats)
  };
}

export function buildBrief(task) {
  const summary = task.summary;
  const firstDate = task.reviews
    .map((review) => review.date)
    .filter(Boolean)
    .sort()[0];
  const lastDate = task.reviews
    .map((review) => review.date)
    .filter(Boolean)
    .sort()
    .at(-1);
  const topIssues = summary.issueStats.slice(0, 3);

  return {
    overview: {
      sampleSize: summary.total,
      timeRange: firstDate && lastDate ? `${firstDate} 至 ${lastDate}` : "未提供",
      negativeRate: summary.negativeRate,
      imageSamples: summary.imageCount
    },
    issueDistribution: topIssues.map((issue) => ({
      name: issue.name,
      count: issue.count,
      ratio: issue.ratio,
      note: `在差评样本中占比 ${issue.ratio}%，共 ${issue.count} 条。`
    })),
    keywords: summary.keywordStats,
    imageSummary: summary.imageStats,
    rootCauses: summary.rootCauses,
    suggestions: summary.suggestions,
    disclaimer: "V1.0 样本未进行刷单或恶意评价清洗，结论用于辅助决策，请结合原文与业务现场复核。"
  };
}

export function analyzeTask({
  name,
  rows,
  images = [],
  labels,
  thresholds = DEFAULT_THRESHOLDS,
  owner,
  source = "csv"
}) {
  const imageMap = new Map(
    images
      .filter((image) => image?.reviewId)
      .map((image) => [
        image.reviewId,
        {
          ...image,
          reviewThreshold:
            Number(thresholds.imageReviewConfidence) ||
            DEFAULT_THRESHOLDS.imageReviewConfidence
        }
      ])
  );
  const reviews = rows.map((row, index) =>
    normalizeRow(row, labels, index, imageMap)
  );
  const task = {
    id: `task_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    name: cleanText(name) || "未命名分析任务",
    createdAt: new Date().toISOString(),
    owner,
    source,
    status: "completed",
    thresholds,
    reviews
  };
  task.summary = summarizeReviews(reviews, thresholds);
  task.brief = buildBrief(task);
  return task;
}

export function publicTaskSummary(task, includeReviews = false) {
  const clone = {
    id: task.id,
    name: task.name,
    createdAt: task.createdAt,
    owner: task.owner,
    source: task.source,
    status: task.status,
    engine: task.engine || "local-rule",
    warnings: task.warnings || [],
    thresholds: task.thresholds,
    summary: task.summary,
    brief: task.brief,
    skus: [...new Set(task.reviews.map((review) => review.sku))],
    dateRange: [
      task.reviews.map((review) => review.date).filter(Boolean).sort()[0] || "",
      task.reviews.map((review) => review.date).filter(Boolean).sort().at(-1) || ""
    ]
  };
  if (includeReviews) clone.reviews = task.reviews;
  return clone;
}

export function createTaskId() {
  return `task_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export function dayDifference(first, second) {
  const a = new Date(`${first}T00:00:00Z`).getTime();
  const b = new Date(`${second}T00:00:00Z`).getTime();
  return Number.isFinite(a) && Number.isFinite(b) ? Math.round((b - a) / DAY_MS) : 0;
}
