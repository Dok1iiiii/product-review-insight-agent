import { analyzeTask } from "./analysis.js";

const SKUS = [
  { name: "云感纯棉家居服", category: "服饰" },
  { name: "柔雾针织开衫", category: "服饰" },
  { name: "轻氧运动套装", category: "运动" },
  { name: "暖绒系带睡袍", category: "家居" },
  { name: "云朵加厚拖鞋", category: "家居" }
];

const NICKNAMES = [
  "山茶小满",
  "晚风收藏家",
  "一颗柚子",
  "北岛来信",
  "认真生活呀",
  "青禾",
  "南窗",
  "橘子汽水",
  "不晚",
  "木棉",
  "橙子妈妈",
  "周末慢半拍"
];

const POSITIVE_COMMENTS = [
  "面料比预想柔软，上身很舒服，颜色也耐看，整体很满意。",
  "做工整齐，没有明显线头，尺码按建议选择刚刚好。",
  "第二次回购了，洗后没有变形，日常穿很舒服。",
  "包装完整，发货也快，实物和详情页描述一致。",
  "版型很利落，通勤穿也合适，这个价格值得。",
  "触摸手感很细腻，家里人也说不错，会推荐给朋友。",
  "第一次买这个品牌，细节处理得挺认真，整体有惊喜。",
  "穿着轻便不闷，尺码准确，客服回复也很及时。",
  "颜色很温柔，拍照很自然，日常搭配很方便。",
  "收到后检查了一遍，没有污渍和破损，整体不错。"
];

const NEUTRAL_COMMENTS = [
  "整体还可以，版型合适，不过面料比想象中薄一点，先穿一段时间再看。",
  "颜色和图片基本接近，做工正常，价格如果再低一点会更划算。",
  "尺码建议挺准确，刚收到有一点折痕，整理后好多了。",
  "东西本身没问题，物流时间比预计多了一天，其他都正常。",
  "穿着舒适度中规中矩，包装比较简单，暂时没有发现质量问题。"
];

const NEGATIVE_TEMPLATES = [
  {
    tag: "logistics",
    comments: [
      "发货慢，下单三天才揽收，物流一直不更新，等到最后一天才收到。",
      "派送延迟了两次，联系客服只说帮忙催，整个等待过程非常焦虑。",
      "迟迟不发货，页面承诺的时间完全没做到，体验很差。"
    ],
    keyword: "物流慢",
    defect: "无明显瑕疵"
  },
  {
    tag: "quality",
    comments: [
      "洗一次就起球，袖口还有线头，和这个价位不匹配。",
      "穿了两次发现开线，走线歪得明显，质量实在一般。",
      "面料有刺鼻异味，晒了两天都散不掉，不太敢直接穿。",
      "收到就发现边缘有破损，材质也偏薄，感觉很失望。"
    ],
    keyword: "起球",
    defect: "破损开裂"
  },
  {
    tag: "size",
    comments: [
      "尺码偏小，按平时码数买完全扣不上，建议至少大一码。",
      "版型偏大，肩宽空得很明显，和尺码表不一致。",
      "尺寸完全不对，裤腿短了一截，换货又很麻烦。"
    ],
    keyword: "偏小",
    defect: "无明显瑕疵"
  },
  {
    tag: "color",
    comments: [
      "实物和图片颜色差很多，图片是奶白，收到偏灰。",
      "色差明显，颜色比详情页深了两个色号，有点后悔。",
      "实物颜色不太对，在自然光下看更明显。"
    ],
    keyword: "色差",
    defect: "无明显瑕疵"
  },
  {
    tag: "packaging",
    comments: [
      "外包装压扁了，盒子已经破损，好在商品还能用。",
      "快递盒裂开一道口子，里面没有缓冲，包装保护太差。",
      "包装破损明显，送人的计划只能取消。"
    ],
    keyword: "包装破损",
    defect: "包装损坏"
  },
  {
    tag: "service",
    comments: [
      "客服回复很慢，一个问题问了三次都没有明确答案。",
      "退货流程一直卡着，售后没人处理，体验非常差。",
      "客服态度敷衍，只会复制话术，没有真正解决问题。"
    ],
    keyword: "客服响应慢",
    defect: "无法判定"
  },
  {
    tag: "value",
    comments: [
      "这个价格不太值，做工和材质都比较普通。",
      "收到后感觉性价比低，优惠后入手还是有点后悔。",
      "价格偏高，实际体验没有达到预期。"
    ],
    keyword: "性价比低",
    defect: "划痕污渍"
  }
];

const MULTI_ISSUE_TEMPLATES = [
  "物流慢就算了，拆开发现外包装破损，衣服边角也被压皱。",
  "尺码偏小而且有明显色差，客服回复也慢，一次踩了好几个坑。",
  "材质起球、线头很多，客服只说正常现象，售后的处理方式让人失望。",
  "包装破损，里面的杯子有划痕，商品本身还发错了颜色。"
];

function mulberry32(seed) {
  return function random() {
    let value = (seed += 0x6d2b79f5);
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function pick(list, random) {
  return list[Math.floor(random() * list.length)];
}

function formatDate(date) {
  return date.toISOString().slice(0, 10);
}

function createDemoSvg(label, kind) {
  const palette = {
    broken: ["#eee9e5", "#a65f5f"],
    stain: ["#ecebe8", "#9c7b51"],
    size: ["#e9eef3", "#486f92"],
    packaging: ["#f0ece5", "#9a7b55"],
    normal: ["#edf1ee", "#4f7c67"],
    unknown: ["#f0f1f3", "#717984"]
  };
  const [background, accent] = palette[kind] || palette.unknown;
  const safeLabel = String(label).replace(/[<>&"]/g, "");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480" viewBox="0 0 640 480">
  <rect width="640" height="480" fill="${background}"/>
  <rect x="56" y="50" width="528" height="380" rx="18" fill="#ffffff"/>
  <path d="M125 150h390M125 214h390M125 278h250" stroke="#d7dce1" stroke-width="12" stroke-linecap="round"/>
  <circle cx="462" cy="326" r="72" fill="none" stroke="${accent}" stroke-width="12" opacity=".42"/>
  <path d="M414 278l96 96M510 278l-96 96" stroke="${accent}" stroke-width="12" stroke-linecap="round" opacity=".55"/>
  <text x="125" y="362" font-family="Microsoft YaHei, sans-serif" font-size="25" fill="#4c535c">${safeLabel}</text>
  <text x="462" y="404" text-anchor="middle" font-family="Microsoft YaHei, sans-serif" font-size="16" fill="#858c94">示例晒图</text>
</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function imageDefectFor(template, index, random) {
  if (!template.defect || template.defect === "无明显瑕疵") {
    return random() > 0.2 ? "无明显瑕疵" : "无法判定";
  }
  if (index % 13 === 0) return "无法判定";
  return template.defect;
}

function createRows() {
  const random = mulberry32(20261130);
  const rows = [];
  const start = new Date("2026-09-01T00:00:00Z");
  const end = new Date("2026-11-28T00:00:00Z");

  for (let index = 0; index < 186; index += 1) {
    const sku = SKUS[index % SKUS.length];
    const dayOffset = Math.floor(random() * 89);
    const date = new Date(start.getTime() + dayOffset * 86400000);

    let type = random();
    if (date >= new Date("2026-11-16T00:00:00Z") && date <= new Date("2026-11-21T00:00:00Z")) {
      type -= 0.16;
    }

    let content;
    let rating;
    let template = null;
    let imagePreset = "";
    let imageFileName = "";

    if (type < 0.58) {
      content = pick(POSITIVE_COMMENTS, random);
      rating = random() > 0.12 ? 5 : 4;
    } else if (type < 0.7) {
      content = pick(NEUTRAL_COMMENTS, random);
      rating = 3;
    } else {
      const issueIndex = Math.floor(random() * NEGATIVE_TEMPLATES.length);
      template = NEGATIVE_TEMPLATES[issueIndex];
      content =
        random() > 0.18
          ? pick(template.comments, random)
          : pick(MULTI_ISSUE_TEMPLATES, random);
      rating = random() > 0.35 ? 1 : 2;
      if (content.includes("包装破损") || content.includes("包装压")) {
        template = NEGATIVE_TEMPLATES.find((item) => item.tag === "packaging");
      }
    }

    const withImage = rating <= 2 ? random() < 0.62 : random() < 0.22;
    if (withImage) {
      imagePreset = imageDefectFor(template || { defect: "无明显瑕疵" }, index, random);
      const kindMap = {
        破损开裂: "broken",
        划痕污渍: "stain",
        包装损坏: "packaging",
        无明显瑕疵: "normal",
        无法判定: "unknown"
      };
      imageFileName = `REV2026${String(index + 1).padStart(4, "0")}_${kindMap[imagePreset] || "unknown"}.jpg`;
    }

    rows.push({
      id: `REV2026${String(index + 1).padStart(4, "0")}`,
      content,
      rating,
      date: formatDate(date),
      nickname: pick(NICKNAMES, random),
      sku: sku.name,
      category: sku.category,
      hasImage: withImage,
      imageFileName,
      imagePreset: withImage ? imagePreset : "",
      imageDataUrl: withImage
        ? createDemoSvg(
            imagePreset,
            imagePreset === "破损开裂"
              ? "broken"
              : imagePreset === "划痕污渍"
                ? "stain"
                : imagePreset === "包装损坏"
                  ? "packaging"
                  : imagePreset === "无明显瑕疵"
                    ? "normal"
                    : "unknown"
          )
        : ""
    });
  }

  const weekendPattern = [
    {
      id: "REV2026SPIKE1",
      content: "这一批针织衫洗完后都起球，和客服反馈两天也没人处理。",
      rating: 1,
      date: "2026-11-19",
      nickname: "木棉",
      sku: "柔雾针织开衫",
      category: "服饰",
      hasImage: true,
      imageFileName: "SPIKE_quality_01.jpg",
      imagePreset: "破损开裂",
      imageDataUrl: createDemoSvg("起球与线头", "broken")
    },
    {
      id: "REV2026SPIKE2",
      content: "同批次开衫穿一次就开线，做工明显比上次差。",
      rating: 1,
      date: "2026-11-20",
      nickname: "南窗",
      sku: "柔雾针织开衫",
      category: "服饰",
      hasImage: true,
      imageFileName: "SPIKE_quality_02.jpg",
      imagePreset: "做工瑕疵",
      imageDataUrl: createDemoSvg("开线", "broken")
    },
    {
      id: "REV2026SPIKE3",
      content: "外包装全部压扁，盒子破损，里面衣服也有污渍。",
      rating: 2,
      date: "2026-11-20",
      nickname: "青禾",
      sku: "暖绒系带睡袍",
      category: "家居",
      hasImage: true,
      imageFileName: "SPIKE_packaging_01.jpg",
      imagePreset: "包装损坏",
      imageDataUrl: createDemoSvg("包装压损", "packaging")
    }
  ];
  rows.push(...weekendPattern);
  return rows;
}

export function createDemoTask(labels, thresholds) {
  return analyzeTask({
    name: "11月全店评价复盘 · 示例任务",
    rows: createRows(),
    images: [],
    labels,
    thresholds,
    owner: {
      id: "user_admin",
      name: "林知夏",
      role: "admin"
    },
    source: "demo"
  });
}
