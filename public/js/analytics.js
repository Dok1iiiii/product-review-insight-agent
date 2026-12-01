const POSITIVE = new Set(["positive"]);
const NEGATIVE = new Set(["negative"]);

function pct(part, total) {
  return total ? Math.round((part / total) * 1000) / 10 : 0;
}

function groupIssues(reviews) {
  const negatives = reviews.filter((review) => NEGATIVE.has(review.sentiment));
  const map = new Map();
  for (const review of negatives) {
    for (const tag of review.tags || []) {
      const item = map.get(tag.id) || {
        id: tag.id,
        name: tag.name,
        count: 0,
        evidence: []
      };
      item.count += 1;
      if (item.evidence.length < 3 && !item.evidence.includes(review.content)) {
        item.evidence.push(review.content);
      }
      map.set(tag.id, item);
    }
  }
  return [...map.values()]
    .map((item) => ({ ...item, ratio: pct(item.count, negatives.length) }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "zh-CN"));
}

function groupKeywords(reviews) {
  const map = new Map();
  for (const review of reviews) {
    if (!NEGATIVE.has(review.sentiment)) continue;
    for (const keyword of review.keywords || []) {
      map.set(keyword.word, (map.get(keyword.word) || 0) + keyword.count);
    }
  }
  return [...map.entries()]
    .map(([word, count]) => ({ word, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);
}

function groupSkus(reviews) {
  const map = new Map();
  for (const review of reviews) {
    const item = map.get(review.sku) || {
      sku: review.sku,
      total: 0,
      negatives: 0,
      tags: new Map()
    };
    item.total += 1;
    if (NEGATIVE.has(review.sentiment)) {
      item.negatives += 1;
      for (const tag of review.tags || []) {
        item.tags.set(tag.name, (item.tags.get(tag.name) || 0) + 1);
      }
    }
    map.set(review.sku, item);
  }
  return [...map.values()]
    .map((item) => ({
      sku: item.sku,
      total: item.total,
      negatives: item.negatives,
      negativeRate: pct(item.negatives, item.total),
      topIssues: [...item.tags.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([name, count]) => ({ name, count }))
    }))
    .sort((a, b) => b.negativeRate - a.negativeRate);
}

function buildTrend(reviews) {
  const map = new Map();
  for (const review of reviews) {
    if (!NEGATIVE.has(review.sentiment) || !review.date) continue;
    map.set(review.date, (map.get(review.date) || 0) + 1);
  }
  const points = [...map.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, count]) => ({ date, count, anomaly: false }));
  for (let index = 1; index < points.length; index += 1) {
    const prior = points.slice(Math.max(0, index - 5), index);
    const average = prior.reduce((sum, point) => sum + point.count, 0) / Math.max(1, prior.length);
    points[index].anomaly = points[index].count >= 3 && points[index].count > average * 1.6;
  }
  return points;
}

function imageSummary(reviews) {
  const images = reviews.map((review) => review.image).filter(Boolean);
  const defects = new Map();
  for (const image of images) {
    if (image.needsReview || image.defect === "无明显瑕疵" || !image.counted) continue;
    defects.set(image.defect, (defects.get(image.defect) || 0) + 1);
  }
  const pending = images.filter((image) => image.needsReview).length;
  return {
    total: images.length,
    analyzed: images.length - pending,
    pending,
    defects: [...defects.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
  };
}

export function summarizeReviews(reviews) {
  const total = reviews.length;
  const positive = reviews.filter((review) => POSITIVE.has(review.sentiment)).length;
  const neutral = reviews.filter((review) => review.sentiment === "neutral").length;
  const negative = reviews.filter((review) => NEGATIVE.has(review.sentiment)).length;
  const issueStats = groupIssues(reviews);
  return {
    total,
    positive,
    neutral,
    negative,
    positiveRate: pct(positive, total),
    negativeRate: pct(negative, total),
    imageCount: reviews.filter((review) => review.image).length,
    imageRate: pct(reviews.filter((review) => review.image).length, total),
    pendingImageCount: reviews.filter((review) => review.image?.needsReview).length,
    issueStats,
    keywordStats: groupKeywords(reviews),
    skuStats: groupSkus(reviews),
    trend: buildTrend(reviews),
    imageStats: imageSummary(reviews)
  };
}

export function filterReviews(reviews, filters) {
  return reviews.filter((review) => {
    if (filters.sku && filters.sku !== "all" && review.sku !== filters.sku) return false;
    if (filters.dateFrom && review.date < filters.dateFrom) return false;
    if (filters.dateTo && review.date > filters.dateTo) return false;
    if (filters.sentiment && filters.sentiment !== "all" && review.sentiment !== filters.sentiment) {
      return false;
    }
    if (
      filters.issue &&
      filters.issue !== "all" &&
      !(review.tags || []).some((tag) => tag.id === filters.issue)
    ) {
      return false;
    }
    if (
      filters.keyword &&
      filters.keyword !== "all" &&
      !(review.keywords || []).some((keyword) => keyword.word === filters.keyword)
    ) {
      return false;
    }
    if (
      filters.hasImage &&
      filters.hasImage !== "all" &&
      String(Boolean(review.image)) !== filters.hasImage
    ) {
      return false;
    }
    if (
      filters.needsReview &&
      filters.needsReview !== "all" &&
      String(Boolean(review.image?.needsReview)) !== filters.needsReview
    ) {
      return false;
    }
    return true;
  });
}

export function paginate(list, page, pageSize) {
  const totalPages = Math.max(1, Math.ceil(list.length / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  return {
    items: list.slice((safePage - 1) * pageSize, safePage * pageSize),
    page: safePage,
    totalPages
  };
}
