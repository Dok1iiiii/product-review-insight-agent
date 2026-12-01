import { buildBrief, summarizeReviews } from "./analysis.js";
import { IMAGE_DEFECTS } from "./labels.js";

function parseJsonResponse(text) {
  const trimmed = String(text || "").trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const firstBrace = candidate.indexOf("{");
  const lastBrace = candidate.lastIndexOf("}");
  if (firstBrace === -1 || lastBrace === -1) {
    throw new Error("模型未返回可解析的 JSON");
  }
  return JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
}

function chunks(list, size) {
  const result = [];
  for (let index = 0; index < list.length; index += size) {
    result.push(list.slice(index, index + size));
  }
  return result;
}

async function callChat(config, messages, signal) {
  const response = await fetch(config.endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.apiKey}`
    },
    body: JSON.stringify({
      model: config.model,
      temperature: 0.1,
      messages,
      response_format: { type: "json_object" }
    }),
    signal
  });
  if (!response.ok) {
    const message = await response.text();
    throw new Error(`模型请求失败 (${response.status}): ${message.slice(0, 220)}`);
  }
  const payload = await response.json();
  const text = payload?.choices?.[0]?.message?.content;
  if (!text) throw new Error("模型响应缺少 message.content");
  return parseJsonResponse(text);
}

function mergeTextResults(task, result, validLabels) {
  const byId = new Map(
    (result.reviews || []).map((item) => [String(item.id), item])
  );
  const labelsById = new Map(validLabels.map((label) => [label.id, label]));
  const validSentiments = new Set(["positive", "neutral", "negative"]);

  for (const review of task.reviews) {
    const enriched = byId.get(review.id);
    if (!enriched) continue;
    if (validSentiments.has(enriched.sentiment)) review.sentiment = enriched.sentiment;

    if (Array.isArray(enriched.tags)) {
      const tags = enriched.tags
        .slice(0, 3)
        .map((id) => labelsById.get(String(id)))
        .filter(Boolean)
        .map((label) => ({ id: label.id, name: label.name, matchedTexts: [] }));
      if (tags.length) review.tags = tags;
    }
    if (Array.isArray(enriched.keywords)) {
      review.keywords = enriched.keywords
        .map((word) => String(word).trim())
        .filter(Boolean)
        .slice(0, 5)
        .map((word) => ({ word, count: 1 }));
    }
    if (enriched.reason) review.aiReason = String(enriched.reason).trim();
  }
}

function mergeImageResults(task, result) {
  const items = Array.isArray(result.images) ? result.images : [];
  for (const item of items) {
    const review = task.reviews.find((candidate) => candidate.id === String(item.id));
    if (!review?.image) continue;
    const defect = IMAGE_DEFECTS.includes(item.defect) ? item.defect : "无法判定";
    const confidence = Math.max(0, Math.min(1, Number(item.confidence) || 0));
    const threshold = Number(task.thresholds?.imageReviewConfidence) || 0.75;
    review.image.defect = defect;
    review.image.confidence = confidence;
    review.image.needsReview = defect === "无法判定" || confidence < threshold;
    review.image.counted = !review.image.needsReview && defect !== "无明显瑕疵";
    review.image.evidence = String(item.evidence || "多模态模型返回的识别结论。");
    review.image.source = "multimodal-model";
  }
}

export async function enhanceTaskWithAi(task, config, labels) {
  if (!config?.enabled) {
    return {
      used: false,
      engine: "local-rule",
      warnings: []
    };
  }

  const activeLabels = labels.filter((label) => label.enabled !== false);
  const warnings = [];
  const timeoutMs = Number(config.timeoutMs) || 45_000;

  try {
    for (const batch of chunks(task.reviews, Number(config.textBatchSize) || 30)) {
      const result = await callChat(
        config,
        [
          {
            role: "system",
            content:
              "你是电商评论分析 Agent。只依据用户提供的原文与评分判断，不补写事实。输出严格 JSON。"
          },
          {
            role: "user",
            content: JSON.stringify({
              task: "分析以下商品评价",
              labels: activeLabels.map(({ id, name, keywords }) => ({
                id,
                name,
                keywords
              })),
              outputSchema: {
                reviews: [
                  {
                    id: "原评价ID",
                    sentiment: "positive | neutral | negative",
                    tags: ["1-3个标签ID"],
                    keywords: ["仅差评问题词，最多5个"],
                    reason: "一句话AI解读"
                  }
                ]
              },
              reviews: batch.map(({ id, content, rating, sku }) => ({
                id,
                content,
                rating,
                sku
              }))
            })
          }
        ],
        AbortSignal.timeout(timeoutMs)
      );
      mergeTextResults(task, result, activeLabels);
    }
  } catch (error) {
    warnings.push(`文本模型回退到本地规则：${error.message}`);
  }

  const imageReviews = task.reviews.filter(
    (review) => review.image?.dataUrl?.startsWith("data:image/")
  );
  const maxImages = Number(config.maxImages) || 40;
  if (imageReviews.length > maxImages) {
    warnings.push(
      `本次仅将前 ${maxImages} 张真实上传图片送入多模态模型，其余图片保留待复核。`
    );
  }

  const modelImages = imageReviews.slice(0, maxImages);
  for (const batch of chunks(modelImages, 4)) {
    try {
      const result = await callChat(
        { ...config, model: config.visionModel || config.model },
        [
          {
            role: "system",
            content:
              "你是商品晒图质检 Agent。仅判断图片中可见内容，不得推断图片外事实。枚举必须严格遵守。输出严格 JSON。"
          },
          {
            role: "user",
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  task: "识别以下商品评价晒图",
                  allowedDefects: IMAGE_DEFECTS,
                  outputSchema: {
                    images: [
                      {
                        id: "对应评价ID",
                        defect: "固定枚举之一",
                        confidence: 0.0,
                        evidence: "只描述图中可见证据"
                      }
                    ]
                  },
                  images: batch.map((review) => ({
                    id: review.id,
                    fileName: review.image.fileName
                  }))
                })
              },
              ...batch.map((review) => ({
                type: "image_url",
                image_url: {
                  url: review.image.dataUrl,
                  detail: "low"
                }
              }))
            ]
          }
        ],
        AbortSignal.timeout(timeoutMs)
      );
      mergeImageResults(task, result);
    } catch (error) {
      warnings.push(`图片模型批次回退到待复核：${error.message}`);
    }
  }

  task.summary = summarizeReviews(task.reviews, task.thresholds);
  task.brief = buildBrief(task);
  return {
    used: true,
    engine: "multimodal-model",
    warnings
  };
}
