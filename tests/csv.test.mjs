import test from "node:test";
import assert from "node:assert/strict";
import { parseCsv, validateCsv } from "../public/js/utils.js";

test("CSV 解析支持引号、逗号和换行", () => {
  const rows = parseCsv('id,content\r\nA,"有逗号, 也有\n换行"\r\n');
  assert.equal(rows.length, 2);
  assert.equal(rows[1][1], "有逗号, 也有\n换行");
});

test("CSV 校验区分有效行与异常行", () => {
  const input = [
    "评价ID,评价内容,评分,评价时间,买家昵称,商品SKU,是否带图,商品类目",
    "A-1,整体不错,5,2026-11-01,用户A,商品A,是,家居",
    ",缺少ID,2,2026-11-02,用户B,商品B,否,家居",
    "A-1,重复ID,1,2026-11-03,用户C,商品C,否,家居"
  ].join("\n");
  const result = validateCsv(input);
  assert.equal(result.total, 3);
  assert.equal(result.validRows.length, 1);
  assert.equal(result.anomalies.length, 2);
  assert.ok(result.anomalies[0].issues.includes("缺少评价 ID"));
  assert.ok(result.anomalies[1].issues.includes("评价 ID 重复"));
});
