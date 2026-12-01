import test from "node:test";
import assert from "node:assert/strict";
import { analyzeTask, summarizeReviews } from "../src/analysis.js";
import { DEFAULT_LABELS, DEFAULT_THRESHOLDS } from "../src/labels.js";

const owner = { id: "test_admin", name: "测试管理员", role: "admin" };

test("文本分析识别差评、问题标签与关键词", () => {
  const task = analyzeTask({
    name: "单条测试",
    rows: [
      {
        id: "R-1",
        content: "洗一次就起球，物流也慢，客服一直不回复。",
        rating: 1,
        date: "2026-11-01",
        sku: "测试针织衫",
        nickname: "测试用户"
      }
    ],
    labels: DEFAULT_LABELS,
    thresholds: DEFAULT_THRESHOLDS,
    owner
  });
  const review = task.reviews[0];
  assert.equal(review.sentiment, "negative");
  assert.ok(review.tags.some((tag) => tag.id === "quality"));
  assert.ok(review.tags.some((tag) => tag.id === "logistics"));
  assert.ok(review.keywords.some((keyword) => keyword.word === "起球"));
});

test("正向评价不会残留问题标签", () => {
  const task = analyzeTask({
    name: "正向测试",
    rows: [
      {
        id: "R-2",
        content: "这个价格值得，面料也柔软，整体很满意。",
        rating: 5,
        date: "2026-11-02",
        sku: "测试家居服",
        nickname: "测试用户"
      }
    ],
    labels: DEFAULT_LABELS,
    thresholds: DEFAULT_THRESHOLDS,
    owner
  });
  assert.equal(task.reviews[0].sentiment, "positive");
  assert.deepEqual(task.reviews[0].tags, []);
});

test("低置信度晒图进入待复核且不计入瑕疵统计", () => {
  const task = analyzeTask({
    name: "晒图测试",
    rows: [
      {
        id: "R-3",
        content: "包装破损了。",
        rating: 2,
        date: "2026-11-03",
        sku: "测试商品",
        nickname: "测试用户"
      }
    ],
    images: [
      {
        reviewId: "R-3",
        fileName: "R-3.jpg",
        dataUrl: "data:image/jpeg;base64,AA=="
      }
    ],
    labels: DEFAULT_LABELS,
    thresholds: DEFAULT_THRESHOLDS,
    owner
  });
  assert.equal(task.reviews[0].image.defect, "无法判定");
  assert.equal(task.reviews[0].image.needsReview, true);
  assert.equal(task.summary.imageStats.pending, 1);
  assert.equal(task.summary.imageStats.defects.length, 0);
});

test("筛选结果摘要根据样本重新计算占比", () => {
  const reviews = [
    { sentiment: "positive", sku: "A", tags: [], keywords: [], image: null, date: "2026-11-01" },
    { sentiment: "negative", sku: "A", tags: [{ id: "quality", name: "质量问题" }], keywords: [{ word: "起球", count: 1 }], image: null, date: "2026-11-02" },
    { sentiment: "negative", sku: "B", tags: [{ id: "size", name: "尺寸不符" }], keywords: [{ word: "偏小", count: 1 }], image: null, date: "2026-11-02" }
  ];
  const summary = summarizeReviews(reviews);
  assert.equal(summary.total, 3);
  assert.equal(summary.negativeRate, 66.7);
  assert.equal(summary.issueStats.length, 2);
});
