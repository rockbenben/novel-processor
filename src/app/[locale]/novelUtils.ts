import { textLines } from "@/app/utils/textUtils";
import { splitTextIntoLines, compressNewlines, isChapterTitleLine, isChapterTitleTooLong, detectChapterUnit, isNumericProse, normalizeNewlines, toHalfWidth, cleanLines, filterLines, splitParagraph, dedupeAdjacentLines, isSeparatorBar, escapeRegExp, pureNumberRegex, novelSectionHeaderRegex, specialLineStartRegex, numberStartRegex, punctuationEndRegex, numberEndRegex, CHAPTER_MARKERS, CHAPTER_TITLE_MAX_LEN } from "@/app/utils";

// 只折叠章节、栏目及广告规则涉及的字形。逐字替换保留匹配下标，裁剪时仍使用原文。
const matchingVariants: Record<string, string> = {
  節: "节", 冊: "册", 捲: "卷", 迴: "回", 兩: "两", 萬: "万", 貳: "贰", 參: "叁", 叄: "叁", 陸: "陆",
  語: "语", 頁: "页", 終: "终", 後: "后", 記: "记", 錄: "录", 聲: "声", 課: "课", 憶: "忆", 顧: "顾",
  應: "应", 頭: "头", 來: "来", 過: "过", 賽: "赛", 遊: "游", 張: "张", 簡: "简", 創: "创", 標: "标", 籤: "签",
  請: "请", 瀏: "浏", 覽: "览", 無: "无", 盜: "盗", 費: "费", 書: "书", 發: "发", 關: "关",
  複: "复", 復: "复", 製: "制", 號: "号", 鍵: "键", 訂: "订", 獎: "奖", 轉: "转", 說: "说",
  讀: "读", 絲: "丝", 廣: "广", 閱: "阅", 閲: "阅", 聯: "联", 員: "员", 該: "该", 資: "资", 權: "权",
  歸: "归", 僅: "仅", 個: "个", 學: "学", 習: "习", 載: "载", 時: "时", 觀: "观", 畢: "毕",
  刪: "删", 內: "内", 網: "网", 從: "从", 別: "别", 購: "购", 買: "买", 謝: "谢", 對: "对",
  絕: "绝", 覺: "觉", 碼: "码", 試: "试", 筆: "笔", 閣: "阁", 電: "电", 於: "于", 絡: "络",
  訪: "访", 問: "问", 間: "间", 盡: "尽", 蝟: "猬", 貓: "猫", 蘿: "萝", 飛: "飞", 盧: "卢",
  瀘: "泸", 縱: "纵", 晉: "晋", 輸: "输", 臺: "台", 點: "点", 夢: "梦", 橫: "横",
  備: "备", 機: "机",
};
const matchingVariantRegex = new RegExp(`[${Object.keys(matchingVariants).join("")}]`, "g");
const normalizeMatchingText = (text: string) => text.replace(matchingVariantRegex, (char) => matchingVariants[char]);
const normalizeChapterText = (text: string) => normalizeMatchingText(toHalfWidth(text));
const detectNovelChapterUnit = (lines: Iterable<string>) => detectChapterUnit(lines, normalizeChapterText);

// 将中文数字转为阿拉伯数字（支持到万级,含大写数字）。
// 万级与大写(壹贰叁…拾佰仟萬)必须支持:chapterTitleRegex 接受这些字符,
// 长篇网文跨过第 9999 章是常态 —— 解析不出序号的章节全被排到文档末尾。
export const chineseNumeralToNumber = (input: string): number | null => {
  const map: Record<string, number> = {
    零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
    壹: 1, 贰: 2, 叁: 3, 肆: 4, 伍: 5, 陆: 6, 柒: 7, 捌: 8, 玖: 9,
  };
  const unit: Record<string, number> = { 十: 10, 拾: 10, 百: 100, 佰: 100, 千: 1000, 仟: 1000 };
  // 位数式写法(一一〇/一二三):全串均为数字字符、不含任何单位且长度>1 时
  // 按位拼接(一一〇 → 110)。下方累加路径会逐位【求和】得到 2 —— 在任何中文
  // 数字读法下都不成立,还会与真实低号章节撞号,触发同章误判整段删除。
  const chars = [...input];
  if (chars.length > 1 && chars.every((ch) => map[ch] !== undefined || /\d/.test(ch))) {
    let v = 0;
    for (const ch of chars) v = v * 10 + (map[ch] ?? Number(ch));
    return v;
  }
  let total = 0;
  let section = 0; // 当前万段内的累计
  let current = 0;
  let has = false;
  for (const ch of input) {
    if (map[ch] !== undefined) {
      current = current + map[ch];
      has = true;
    } else if (unit[ch] !== undefined) {
      if (current === 0) current = 1; // 十、百、千前省略“一”
      section += current * unit[ch];
      current = 0;
      has = true;
    } else if (ch === "万" || ch === "萬") {
      section += current;
      if (section === 0) section = 1; // “万”前省略“一”
      total += section * 10000;
      section = 0;
      current = 0;
      has = true;
    } else if (/\d/.test(ch)) {
      // 阿拉伯数字逐位累入 current,与中文单位正常结合:旧实现遇到任何数字
      // 就 parseInt 首段数字直接返回 —— "第1万章" 解析成 1 而非 10000,
      // reorder 把万章级章节排到最前,同号去重还会把它与"第一章"误判同章。
      current = current * 10 + Number(ch);
      has = true;
    }
  }
  if (!has) return null;
  return total + section + current;
};

export const romanToInt = (s: string): number | null => {
  const map: Record<string, number> = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
  let res = 0;
  let has = false;
  const up = s.toUpperCase();
  for (let i = 0; i < up.length; i++) {
    const val = map[up[i]];
    if (!val) continue;
    has = true;
    const next = i + 1 < up.length ? map[up[i + 1]] || 0 : 0;
    if (val < next) {
      res += next - val;
      i++;
    } else {
      res += val;
    }
  }
  return has ? res : null;
};

const chineseChapterPrefix = /^(?:(?:正文卷?|番外篇?)\s*)?第?\s{0,4}([\d〇零一二两三四五六七八九十百千万萬壹贰叁肆伍陆柒捌玖拾佰仟]+)\s{0,4}([章节卷集幕回部篇册])/;
const englishChapterPrefix = /^(?:chapter|ch)\.?\s*(\d+|[ivxlcdm]+)(?=$|[\s.、:：\-—])/i;
const compactRomanPrefix = /^ch[ivxlcdm]/i;
const romanNumeral = /^m{0,3}(?:cm|cd|d?c{0,3})(?:xc|xl|l?x{0,3})(?:ix|iv|v?i{0,3})$/i;
const numericChapterPrefix = /^\d{1,5}(?=[:：,.，． 、_—\-【])/;
const frontMatter = /^(?:序章|序言|引子|前言|卷首语|扉页|楔子)/;
const backMatter = /^(?:终章|后记|附录|尾声|番外)/;
const volumeLabel = /^(?:正文卷|[上中下][部册])(?=$|[\s：:])/;
const chapterPart = /[（(]([上中下])(?:篇|部)?[）)]/;

type ChapterNumber = { order: number | null; marker: string | null; end: number };
type ChapterTitle = ChapterNumber & { text: string; section: "volume" | "front" | "back" | null };

const readChapterNumber = (normalized: string): ChapterNumber | null => {
  const chinese = normalized.match(chineseChapterPrefix);
  if (chinese) {
    return { order: chineseNumeralToNumber(chinese[1]), marker: chinese[2], end: chinese[0].length };
  }
  if (frontMatter.test(normalized) || backMatter.test(normalized)) return null;
  const english = normalized.match(englishChapterPrefix);
  if (english) {
    const ordinal = english[1];
    // 无分隔的 ch 只接受标准罗马数字，避免把 chill、child 当成章号。
    if (compactRomanPrefix.test(normalized) && !romanNumeral.test(ordinal)) return null;
    const order = /^\d/.test(ordinal) ? Number(ordinal) : romanToInt(ordinal);
    return { order, marker: null, end: english[0].length };
  }
  const numeric = normalized.match(numericChapterPrefix)?.[0];
  return numeric && !isNumericProse(normalized) ? { order: Number(numeric), marker: null, end: numeric.length } : null;
};

export const extractChapterOrder = (title: string): number | null =>
  readChapterNumber(normalizeChapterText(title.trim()))?.order ?? null;

const parseChapterTitle = (line: string, unit: string | null): ChapterTitle | null => {
  const text = line.trim();
  if (!text || isChapterTitleTooLong(text)) return null;
  const normalized = normalizeChapterText(text);
  const number = readChapterNumber(normalized);
  const english = number?.marker === null && englishChapterPrefix.test(normalized);
  const numberedBook = number?.marker === "册" && /^第/.test(normalized) && /^(?:$|[\s：:])/.test(normalized.slice(number.end));
  if (!english && !numberedBook && !isChapterTitleLine(normalized, unit)) return null;

  let section: ChapterTitle["section"] = null;
  if (frontMatter.test(normalized)) section = "front";
  else if (backMatter.test(normalized)) section = "back";
  else if (number?.marker === "卷" || number?.marker === "册" || (!number && volumeLabel.test(normalized))) section = "volume";

  return { text, order: number?.order ?? null, marker: number?.marker ?? null, end: number?.end ?? 0, section };
};

const isSameChapter = (a: ChapterTitle, b: ChapterTitle): boolean => {
  if (a.text === b.text) return true;
  if (a.section !== b.section || a.order === null || a.order !== b.order || a.marker !== b.marker) return false;
  // 普通修订标题可合并，明确分篇的同号标题分别保留。
  if (a.marker !== null) return a.text.match(chapterPart)?.[1] === b.text.match(chapterPart)?.[1];

  // 「5. Apples」和「5. Oranges」只是序号相同，标题还须一致。
  const suffix = ({ text, end }: ChapterTitle) => text.slice(end).replace(/^[\s.、．:：\-—)\]】]*/, "").toLowerCase();
  return suffix(a) === suffix(b);
};

type Chapter = { heading: ChapterTitle; content: string[]; index: number };

const sortChaptersInVolume = (chapters: Chapter[]): Chapter[] => {
  const firstNumbered = chapters.findIndex(({ heading }) => heading.section === null && heading.order !== null);
  const rank = ({ heading, index }: Chapter) => {
    if (heading.section === "volume") return 0;
    if (heading.section === "front") return 1;
    if (heading.section === "back") return 3;
    if (heading.order !== null) return 2;
    return firstNumbered === -1 || index < firstNumbered ? 1 : 3;
  };
  return chapters.sort((a, b) => {
    const first = rank(a);
    const second = rank(b);
    if (first !== second) return first - second;
    if (first === 2) return (a.heading.order ?? 0) - (b.heading.order ?? 0) || a.index - b.index;
    return a.index - b.index;
  });
};

export const reorderChaptersByTitle = (text: string): { output: string; chapters: number } => {
  const unit = detectNovelChapterUnit(textLines(text));
  let volume: Chapter[] = [];
  const volumes = [volume];
  const preface: string[] = [];
  let current: Chapter | null = null;
  let chapters = 0;

  for (const line of textLines(text)) {
    const heading = parseChapterTitle(line, unit);
    if (heading) {
      if (heading.section === "volume" && volume.length) {
        volume = [];
        volumes.push(volume);
      }
      current = { heading, content: [line], index: volume.length };
      volume.push(current);
      chapters++;
    } else if (current) {
      current.content.push(line);
    } else {
      preface.push(line);
    }
  }

  if (chapters === 0) return { output: text, chapters };

  const parts = preface.length ? [preface.join("\n")] : [];
  for (const group of volumes) {
    for (const chapter of sortChaptersInVolume(group)) parts.push(chapter.content.join("\n"));
  }
  // 章节间的空行会随块移动。文末换行应沿用原文，避免换位后凭空多出一行。
  const trailingNewlines = normalizeNewlines(text).match(/\n+$/)?.[0] ?? "";
  const output = compressNewlines(parts.join("\n\n"), 2).replace(/\n+$/, "");
  return { output: output + trailingNewlines.slice(0, 2), chapters };
};

// 普通空格可能是标题的一部分。只在有明显间隔或标题附注后接完整句子时分行。
export const splitInlineChapterTitles = (text: string, unit?: string | null): string => {
  const chapterUnit = unit === undefined ? detectNovelChapterUnit(textLines(text)) : unit;
  const lines = Array.from(textLines(text), line => splitChapterLine(line, chapterUnit));
  return lines.join("\n");
};

function splitChapterLine(line: string, chapterUnit: string | null) {
  const trimmed = line.trim();
  const number = readChapterNumber(normalizeChapterText(trimmed));
  if (!number) return line;
  const rest = trimmed.slice(number.end);
  for (const gap of rest.matchAll(/[ 　]{2,}|\t[ \t　]*|[）)]/g)) {
    const index = number.end + gap.index;
    if (index > CHAPTER_TITLE_MAX_LEN * 2) break;
    const afterParenthesis = /^[）)]/.test(gap[0]);
    const heading = trimmed.slice(0, index + (afterParenthesis ? 1 : 0)).trimEnd();
    const body = trimmed.slice(index + gap[0].length).trimStart();
    if (afterParenthesis && !body.endsWith("。")) continue;
    if (!body || (!rest.slice(0, gap.index).trim() && !/[。！？.!?]$/.test(body))) continue;
    if (parseChapterTitle(heading, chapterUnit)) return heading + "\n\n" + body;
  }
  // 超过标题长度上限的无空格句子仍可从「第 X 章」后分出。
  if (number.marker === "章" && trimmed.length > CHAPTER_TITLE_MAX_LEN && /^\p{L}[^\s]*。$/u.test(rest)) {
    return trimmed.slice(0, number.end) + "\n\n" + rest;
  }
  return line;
}

// 将每行末尾的数字移除（仅当行长度 >= minLen），偏小说处理语境
export const removeLineEndNumbers = (text: string, minLen = 10): string => {
  return splitTextIntoLines(text)
    .map((line) => (line.length >= minLen ? line.replace(/\d+$/, "") : line))
    .join("\n");
};

// 清除常见小说站点的水印/落款/提示等杂质（可逐步扩充）
export const stripNovelArtifacts = (text: string): string => {
  return (
    text
      // 清除乱码：私用区(PUA, U+E000–U+F8FF) 字符与替换符 (U+FFFD)
      .replace(/[\uE000-\uF8FF\uFFFD]/g, " ")
      // HTML 残留的不间断空格（含可选分号）
      .replace(/&nbsp;?/g, " ")
      .replace(/Added Url/g, "")
      .replace(/【待[续續]】/g, "")
  );
  // 站点版权/导航提示类广告【不在这里】—— 一律走 stripAdLines 的行级线索判据，
  // 本函数只做字符级清洗。
};

// 网址只吃 URL 安全字符，紧跟其后的汉字仍属于行内容。
const AD_URL = /(?:https?:\/\/|www\.)[A-Za-z0-9._\-\/:?&%#=~+@]{4,}/gi;
// 标签和网址必须占据整行，避免把正文里的「下载地址」当成广告起点。
const AD_URL_LABEL = String.raw`(?:(?:首发)?网址|下载地址|备用(?:网址|地址)|手机站?阅读|更多精校小说尽在[\p{L}\p{N}._-]{1,20}下载)`;
const AD_URL_LINE = new RegExp(
  String.raw`^(?:[【\[(（]\s*|[=\-—─═_*#~|]{3,}\s*)?(?:${AD_URL_LABEL}\s*[:：]?\s*)?${AD_URL.source}[\s。！？!】\])）]*$`,
  "iu",
);

// 小说正文里几乎不会出现的广告线索；命中处即广告起点。
// 含「加群 / 加入群聊 / 防盗链 / NBA.com / reference.com」这类字样的正文句必须原样
// 保留 —— 所以这些词只作辅助特征，不进本表。
const AD_CUES: RegExp[] = [
  /请牢记收藏|记住本站|加入收藏|收藏本页|请大家收藏[：:]/,
  /最快更新请?浏览器|最新最快无防盗|无防盗免费找书/,
  /免费找书|加书可加|找书群\s*[：:]?\d{5,}|本书首发/,
  /关注下方【?\s*QQ ?群|复制下方【?\s*QQ ?群号|复制下面群号|群号加入群聊|一键加群|搜索群号|加全订群|抽奖方式[：:]?\S{0,6}群[（(]?群号[：:]/,
  /(?:中转群|小说群|读书群|交流群|粉丝群|广告群|全订群|订阅群|新群|二群|三群)\s*[：:]?\s*\d{5,}/,
  /联系(?:管理|群管|管理员)?\s*(?:QQ|qq)\s*\d{5,}/,
  /如不慎该资源侵犯了您的权益|侵犯了您的权益|版权归所有|本作品仅供读者|文本仅供|仅供个人学习|请在下载后\d+\s*小时|请观看完毕后删除|24小时[內内]?(?:以)?内[除删]/,
  /每月更新\d+|每日更新\d+|日更\d+\s*[+＋]|全网小说资源|小说源共享|资源每日更新/,
  /从此告别书荒|告[，,]?别书荒/,
  /请购买正版书籍|购买正版谢谢合作|支持订阅正版|感谢对作者的支持|拒绝盗版|如果觉得本书不错/,
  /本书由【[^】]{1,12}】整理/,
  /(?:正在)?转码中|转码中[，,]?请稍后再试/,
  /笔趣阁|全文字阅读|txt下载|TXT下载|电子书下载/,
  /资源来自于网络|来自网络，仅作|学习交流使用|学习和试读|更多精彩|请访问|最新章节\W{0,3}请?访问/,
  // 旧 stripNovelArtifacts 里"整块拼齐才命中"的多行水印的残余碎片线索：那几条正则
  // 已删，这些片段必须在这里单独站得住（否则 "本群免费提取全网平台资源" 之类会留下半截）
  /怠惰小说下载器|DownloadAllContent|免费提取全网|全网平台资源|私聊群主|整理[,]?请勿/,
  // 群号行的三种排版：号码在括号内、用破折号引出括号外、或混进混淆字符里
  // 【月漪免费外群1号】——176132292 / 【千寻新免费满文件小说2群：960126270】
  // 【灵梦免费外群6号】——l/-i*/…梦/-首*发830907958
  // 判据取"群"后 30 字内出现 7 位以上连续数字：正文里的电话号码极少与「群」同现，
  // 而作者的打赏鸣谢行（非常感谢【书友160827132928773】的300起点币打赏。）没有「群」，
  // 不该被当成站点广告删掉。
  /群[^\n]{0,30}\d{7,}/,
  // 站方"温馨提醒"话术与引流括号群名
  /合理安排阅读时间|杜绝沉迷网络|尽在【[^】]{0,14}群】/,
];

// 一次粗筛再逐条定位：绝大多数正文行不会命中这条并集，省掉全行逐条扫描。
const AD_CUE_SOURCES = AD_CUES.map((re) => `(?:${re.source})`).join("|");
const AD_CUE_UNION = new RegExp(AD_CUE_SOURCES, "i");
// 裁切点已经由广告话术确定时，判断其后还有没有正文也要扣除网址。
const AD_TAIL_RESIDUE = new RegExp(`${AD_CUE_SOURCES}|(?:${AD_URL.source})`, "gi");

// 小说站点品牌名：一行里同时出现 ≥2 个基本不可能是正文（引流横幅的站名清单）
const AD_SITE_BRANDS = ["刺猬猫", "菠萝包", "飞卢", "飞泸", "点娘", "少年梦", "息壤", "次元姬", "笔趣阁", "纵横", "晋江", "17k", "18k", "起点", "番茄", "七猫", "搜书吧", "sxsy"];

// 前缀里带这些字样说明"切割点之前的部分也还是广告"（如「更多精彩小说请访问：」），
// 保留下来只会留半截引流话术，所以整行删除。
const AD_PREFIX_RESIDUE = /全网|资源|学习|试读|正版|盗版|版权|书荒|转码|防盗|浏览|输入|群|收藏|请访问|更多精彩|更新\d/;
const AD_SYMBOL_HEAD = /^[\s=\-—─═_*#~|]{3,}/;
const AD_PROSE_TAIL = /[。！？…”』」]$/;
// 前缀停在没闭合的括号里（【千寻新免费满文件小说外群：…】被从"群"处切开时就是这样）——
// 那是广告自己的括号，不是正文断句，保留下来只剩半截。
const adPrefixTrailsInOpenBracket = (s: string): boolean => {
  const open = Math.max(s.lastIndexOf("【"), s.lastIndexOf("《"), s.lastIndexOf("（"), s.lastIndexOf("("));
  const close = Math.max(s.lastIndexOf("】"), s.lastIndexOf("》"), s.lastIndexOf("）"), s.lastIndexOf(")"));
  return open > close;
};
// 挖掉广告片段后，判断"剩下的是不是正文"专用：只认营销词（不含「输入/浏览」这类
// 普通动词，它们常出现在广告话术里但也会出现在正文里），且只数中日韩字——
// URL 残渣的字母不能算成正文长度。
const AD_MARKETING = /群|收藏|网址|http|www|\.com|\.cn|全网|资源|首发|笔阁|正版|盗版|版权|书荒|转码|更新|下载|访问|试读|牢记|域名|本站/;
const adCjkLen = (s: string): number => (s.match(/[一-鿿぀-ヿ]/g) || []).length;
const adContentLen = (s: string): number => (s.match(/[一-鿿぀-ヿA-Za-z0-9]/g) || []).length;
const adBrandCount = (s: string): number => {
  const low = s.toLowerCase();
  return AD_SITE_BRANDS.reduce((n, b) => n + (low.includes(b.toLowerCase()) ? 1 : 0), 0);
};

const AD_HTML_TAG = /<[^>\n]{1,400}>?/g;
// 广告线索命中处若落在 HTML 标签内部，就不能从这里下刀 —— 站点注入的
// <img src="https://aigcc.yuewen.com/imgChapter/…"> 是阅文的 AIGC 内容标识，
// 要整段留着；把标签里的网址切掉会留下半截坏标签。
function adInsideHtmlTag(line: string, at: number): boolean {
  AD_HTML_TAG.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = AD_HTML_TAG.exec(line)) !== null) {
    if (m.index <= at && at < m.index + m[0].length) return true;
    if (m.index > at) break;
  }
  return false;
}

// 排版类 HTML 标签：网页导出的 <p>/</p>/<div>/<br> 本来就是"分段/换行"的另一种写法，
// 转成断点；<font>/<span>/<em> 这类行内样式标签直接去掉，内容一个字不动。
// ⚠ 标签内必须不跨行且限长：防盗乱码里有 <I（三〒） 这种没有闭合的碎片，
// 若允许跨过换行去找下一个 >，就会一路吞掉中间整段正文。
// 白名单 + 标签名整词边界同理：语料里落在尖括号里的还有 <img> AIGC 标识、
// <Take Your Pills> 纪录片名、1.5<D<1.8 不等式，这些必须原样活着。
// ⚠ 标签名后必须紧跟 >、斜杠或空白才算标签：\b 在汉字前也算边界（汉字不是 \w），
// 只靠 \b 会把防盗乱码里的 "<P聣筫…" 当段落标签，一路吃到下一个 > 吞掉整段正文。
// 白名单 + 不跨行 + 限长三者缺一不可。
const HTML_BLOCK_TAG = /<\/?(?:p|div|br)(?=>|[/\s])[^>\n]{0,120}>/gi;
const HTML_INLINE_TAG = /<\/?(?:font|span|em|strong|small|center|u|i|b)(?=>|[/\s])[^>\n]{0,120}>/gi;

const splitHtmlLayoutSections = (text: string): string[] =>
  text.split(HTML_BLOCK_TAG).map((section) => section.replace(HTML_INLINE_TAG, ""));

export const collapseHtmlLayoutTags = (text: string): string => splitHtmlLayoutSections(text).join("\n\n");

// 盗版 TXT 的广告有两种形态：整行横幅（站点品牌名 + 群号 + 版权声明 + 符号包裹），
// 以及接在正文后面的广告尾巴（"…。请牢记收藏,网址 最新最快无防盗…"，也会插在句中）。
// 按线索定位：命中处即广告起点，前缀是成句正文就只裁尾巴，否则整行删。
// ⚠ 别回到"站点原文逐字命中 + [\s\S] 跨行拼块"的多行水印正则 —— 横幅措辞或标点
// 改一个字（品牌名单顺序、逗号有无）就整片失配，而站点天天改。
export const stripAdLines = (text: string): string => {
  const out: string[] = [];
  let unchanged = !text.includes("\r");
  for (const rawLine of textLines(text)) {
    const line = rawLine.trim();
    const matchingLine = normalizeMatchingText(line);
    if (AD_URL_LINE.test(matchingLine)) { unchanged = false; continue; }
    if (!matchingLine || !AD_CUE_UNION.test(matchingLine)) {
      out.push(rawLine);
      continue;
    }
    unchanged = false;
    // 链接路径中的词和数字不算独立广告线索。等长掩码保留原文的裁切下标。
    const cueLine = matchingLine.replace(AD_URL, (url) => " ".repeat(url.length));
    let cut = -1;
    for (const re of AD_CUES) {
      const m = re.exec(cueLine);
      if (m && m.index >= 0 && (cut === -1 || m.index < cut)) cut = m.index;
    }
    if (cut === -1) {
      // 只有并集粗筛命中、逐条线索都没定位到（例如正文里出现了品牌名之一）
      if (adBrandCount(cueLine) >= 2 && line.length > 12 && AD_CUE_UNION.test(cueLine)) continue;
      out.push(rawLine);
      continue;
    }
    if (adInsideHtmlTag(line, cut)) {
      // 命中处在 HTML 标签里（注入的 <img> AIGC 标识等）：整行原样保留
      out.push(rawLine);
      continue;
    }
    if (AD_SYMBOL_HEAD.test(line)) continue; // 符号包头的横幅行，整行都是广告
    const prefix = matchingLine.slice(0, cut).trimEnd();
    const originalPrefix = line.slice(0, cut).trimEnd();
    const tail = matchingLine.slice(cut);
    // 前缀本身就是广告（空、含引流残片、品牌名堆叠、停在未闭合的括号里）→ 整行删
    const cuePrefix = cueLine.slice(0, cut);
    const prefixClean = !!prefix && !adPrefixTrailsInOpenBracket(prefix) &&
      !AD_PREFIX_RESIDUE.test(cuePrefix) && !AD_URL_LINE.test(prefix) && adBrandCount(cuePrefix) <= 1;
    if (!prefixClean) continue;
    // 短且无句末标点的广告可以直接裁尾。更长或有标点的尾巴需要检查正文是否继续。
    const tailIsAdRun = tail.length <= 80 && !/[。！？]/.test(tail);
    if (!tailIsAdRun) {
      const residue = tail.replace(AD_TAIL_RESIDUE, " ");
      if (AD_PROSE_TAIL.test(prefix) && adContentLen(prefix) >= 1) {
        // 正文前缀已有断句。尾巴扣除广告线索后只剩标点时可安全裁掉，否则保留可能的后续正文。
        out.push(/^[\s\p{P}]*$/u.test(residue) ? originalPrefix : rawLine);
      } else if (adCjkLen(residue) >= 8 && !AD_MARKETING.test(residue)) {
        out.push(rawLine);
      }
      continue;
    }
    // 前缀够长（或本身就是「“好。”」这类带句末标点的短对话）就保留正文、只裁尾巴；
    // 前缀只是「5:」这种引子，说明整行都是广告 → 删行。
    if (adContentLen(prefix) >= 6 || (AD_PROSE_TAIL.test(prefix) && adContentLen(prefix) >= 1)) out.push(originalPrefix);
  }
  return unchanged ? text : out.join("\n");
};

// 合并同章重复标题：相邻或只隔一行纯数字页码。
// 删除多余行，保留较长（更完整）的标题，等长留靠前者。在"去空行后"的序列上判断（忽略空行），贪心吸收链式重复。
export const collapseDuplicateChapterTitles = (lines: string[]): string[] => {
  const unit = detectNovelChapterUnit(lines);
  const out: string[] = [];
  const nextNonEmpty = (start: number) => {
    while (start < lines.length && !lines[start].trim()) start++;
    return start;
  };
  for (let i = 0; i < lines.length; i++) {
    let kept = lines[i];
    let title = parseChapterTitle(kept, unit);
    while (title) {
      let next = nextNonEmpty(i + 1);
      if (next < lines.length && pureNumberRegex.test(toHalfWidth(lines[next].trim()))) next = nextNonEmpty(next + 1);
      if (next >= lines.length) break;
      const candidate = parseChapterTitle(lines[next], unit);
      if (!candidate || !isSameChapter(title, candidate)) break;
      if (candidate.text.length > title.text.length) {
        kept = lines[next];
        title = candidate;
      }
      i = next;
    }
    out.push(kept);
  }
  return out;
};

export interface NovelFormatOptions {
  enableChapterSplit: boolean;
  filterText: string;
  maxFilterLineLength: number;
  enableLineEndNumbers: boolean;
  enableParagraphSplit: boolean;
  smartLineBreak: boolean;
  enableTrim: boolean;
  mergeDuplicateChapterTitles: boolean;
  removeDuplicateLines: boolean;
  enableIndent: boolean;
  removeSeparators?: boolean;
  specialStart: string;
}

const normalizeChapterSeparator = (line: string, unit: string | null): string => {
  if (!/[、：:]/.test(line)) return line;
  const trimmed = line.trimStart();
  const heading = parseChapterTitle(trimmed, unit);
  if (!heading?.marker) return line;
  const punctuation = trimmed.charAt(heading.end);
  if (!/[、：:]/.test(punctuation)) return line;
  const separator = line.length - trimmed.length + heading.end;
  if (punctuation === "、" && readChapterNumber(normalizeChapterText(line.slice(separator + 1).trimStart()))?.marker) return line;
  return line.slice(0, separator) + " " + line.slice(separator + 1);
};

function* sectionLines(sections: string[]) {
  for (const section of sections) yield* textLines(section);
}

// Keep the common path line-oriented. Reassemble only for optional text filters
// and paragraph splitting, whose ordering must stay unchanged.
function* prepareLines(section: string, opts: NovelFormatOptions, unit: string | null) {
  for (const raw of textLines(section)) {
    const split = opts.enableChapterSplit ? splitChapterLine(raw, unit) : raw;
    const parts = split === raw ? [raw] : split.split("\n");
    for (const part of parts) {
      const line = normalizeChapterSeparator(part, unit);
      yield line.includes("  ") ? line.replace(/([\u4e00-\u9fa5]) {2,}([\u4e00-\u9fa5])/g, (match, g1, g2) =>
        CHAPTER_MARKERS.includes(normalizeMatchingText(g1)) ? match : g1 + " " + g2) : line;
    }
  }
}

const prepareSection = async (section: string, opts: NovelFormatOptions, chapterUnit: string | null): Promise<string[]> => {
  const preparedLines = prepareLines(section, opts, chapterUnit);
  if (!opts.filterText && !opts.enableLineEndNumbers && !opts.enableParagraphSplit) {
    const lines: string[] = [];
    for (const line of preparedLines) {
      const trimmed = line.trim();
      if (!opts.smartLineBreak || trimmed) lines.push(opts.enableTrim ? trimmed : line);
    }
    return lines;
  }
  let prepared = Array.from(preparedLines).join("\n");
  if (opts.filterText) prepared = filterLines(prepared, opts.filterText, { maxLen: opts.maxFilterLineLength });
  if (opts.enableLineEndNumbers) prepared = removeLineEndNumbers(prepared, 10);
  if (opts.enableParagraphSplit) prepared = await splitParagraph(prepared);

  let lines = opts.smartLineBreak ? cleanLines(prepared, opts.enableTrim) : splitTextIntoLines(prepared);
  if (!opts.smartLineBreak && opts.enableTrim) lines = lines.map((line) => line.trim());
  return lines;
};

// 实际文本行由 splitTextIntoLines 产生，不能含有换行。仅在行级拆分后插入这个段落断点。
const paragraphBreak = "\n";

// A spaced ornament such as "* * *" is also a scene boundary. Keep its
// original glyphs and spacing, and never treat sentence punctuation or emoji as a divider.
const isNovelDivider = (line: string): boolean => {
  const compact = line.replace(/\s+/g, "");
  // Unrelated punctuation combinations (e.g. ^_^ or @#$) may be content.
  // Accept repeated ornaments and ordinary mixed horizontal-rule glyphs.
  return isSeparatorBar(compact) &&
    (/^(.)\1{2,}$/u.test(compact) ||
      /^(\p{So})(\p{So})\1(?:\2\1)*\2?$/u.test(compact) ||
      /^([-─━═—=])\1+(?!\1)[\p{So}※]\1{2,}$/u.test(compact) ||
      /^[-=*#_~—─━═·•‧⋯✦✧❋❉◆◇]+$/u.test(compact));
};
const endMarker = /^(?:the\s+end|全文完|全[书書]完|完[结結]?|正文完|完本|완결|본문\s*끝|끝|おわり|終わり|fin|ende|конец)[.!。！]?$/iu;
const isEndMarker = (line: string, previous: string, following: string): boolean => {
  const text = line.trim();
  const inner = text.match(/^(?:\((.+)\)|（(.+)）|\[(.+)\]|【(.+)】)$/u);
  const candidate = inner?.slice(1).find(Boolean) ?? text;
  if (!endMarker.test(candidate)) return false;
  // A hard wrap may occur inside prose ("The end\nof the road", "吃\n完\n饭").
  if (/^the\s+end$/i.test(candidate) && /^\p{Ll}/u.test(following)) return false;
  if (/^(?:完|끝|fin|ende|конец|おわり)$/iu.test(candidate) && !inner &&
      previous && following && !punctuationEndRegex.test(previous) && !/[.!?]$/.test(previous)) return false;
  return true;
};

// Keep the common Chinese-conversion regex unchanged. ASCII punctuation is
// meaningful for mixed-language novels, but not a period in a title or abbreviation.
const abbreviationEnd = /(?:\b(?:mr|mrs|ms|dr|prof|sr|jr|st|vs|etc)\.|\b[A-Z]\.)$/i;
const endsNovelSentence = (previous: string): boolean =>
  punctuationEndRegex.test(previous) ||
  (/[.!?](?:["'”’»\)\]]*)$/u.test(previous) &&
    !abbreviationEnd.test(previous));

// Word spacing differs by writing system, not by the interface language.
// Han, kana and other non-space-delimited scripts concatenate; Latin, Hangul,
// Cyrillic etc. keep a space when two words meet across a hard line break.
const unspacedScript = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const needsWordSpace = (previous: string, current: string): boolean => {
  const left = previous.match(/([\p{L}\p{N}\p{M}])[.,;:!?'"’”»\)\]]*$/u)?.[1];
  const right = current.match(/^[\p{L}\p{N}\p{M}]/u)?.[0];
  return !!left && !!right && !unspacedScript.test(left) && !unspacedScript.test(right);
};

const dedupeAcrossParagraphBreaks = (lines: string[]): string[] => {
  // Preserve existing adjacent-line deduplication across empty lines while keeping HTML boundaries.
  const deduped = dedupeAdjacentLines(lines.filter((line) => line !== paragraphBreak));
  let next = 0;
  return lines.filter((line) => {
    if (line === paragraphBreak) return true;
    if (line !== deduped[next]) return false;
    next++;
    return true;
  });
};

// 繁简转换已在调用方完成。HTML 区块的边界会保留到最终拼接，普通 TXT 断行仍可合并。
export const formatNovelText = async (text: string, opts: NovelFormatOptions): Promise<string> => {
  const normalized = toHalfWidth(stripNovelArtifacts(normalizeNewlines(text)));
  const cleanedSections = splitHtmlLayoutSections(normalized).map(stripAdLines);
  const sourceUnit = detectNovelChapterUnit(sectionLines(cleanedSections));
  const lines: string[] = [];
  for (const section of cleanedSections) {
    if (!section.trim()) continue;
    const prepared = await prepareSection(section, opts, sourceUnit);
    if (!prepared.length) continue;
    if (lines.length) {
      lines.push(paragraphBreak);
    }
    for (const line of prepared) lines.push(line);
  }
  const merged = opts.mergeDuplicateChapterTitles ? collapseDuplicateChapterTitles(lines) : lines;
  const processedLines = opts.removeDuplicateLines
    ? (opts.smartLineBreak && merged.includes(paragraphBreak) ? dedupeAcrossParagraphBreaks(merged) : dedupeAdjacentLines(merged))
    : merged;
  if (!opts.smartLineBreak) {
    const kept = processedLines.filter((line) => line !== paragraphBreak && (!opts.removeSeparators || !isNovelDivider(line)));
    return compressNewlines(kept.join("\n"), 1).trim();
  }

  const chapterUnit = detectNovelChapterUnit(processedLines);
  const result: string[] = [];
  const specialStartRegex = opts.specialStart ? new RegExp(`^${escapeRegExp(opts.specialStart)}`) : null;
  let atParagraphBreak = false;
  let previousWasHeading = false;
  let previousWasEnding = false;
  for (let i = 0; i < processedLines.length; i++) {
    const currentLine = processedLines[i];
    if (currentLine === paragraphBreak) {
      atParagraphBreak = true;
      continue;
    }
    // 分卷阅读 导航标记(网文抓取常见)是噪声,剥离。但要像下方 isSeparatorBar 一样
    // 补段落断点 —— 否则标记前后两段会被 join("") 焊成一行(前句无尾标点时直接粘死),
    // 丢失卷/段边界。
    const sectionStart = normalizeMatchingText(currentLine.slice(0, 5));
    if (sectionStart.startsWith("分卷阅读") && currentLine.length <= 10) {
      result.push("\n\n");
      atParagraphBreak = true;
      continue;
    }

    // Scene dividers are content, not ads. Always preserve their boundary;
    // discard the ornament only when the user explicitly requests it.
    if (isNovelDivider(currentLine)) {
      result.push("\n\n");
      if (!opts.removeSeparators) result.push(currentLine, "\n\n");
      atParagraphBreak = true;
      continue;
    }

    const previousRaw = i > 0 ? processedLines[i - 1] : "";
    const previousLine = previousRaw.trim();
    const currentTrimmed = currentLine.trim();
    const isEnding = isEndMarker(currentLine, previousLine, (processedLines[i + 1] ?? "").trim());
    const adjacentNumbers = numberEndRegex.test(previousLine) && numberStartRegex.test(currentTrimmed);
    const wordSpace = !adjacentNumbers && needsWordSpace(previousLine, currentTrimmed);
    const isChapterOrNumber = parseChapterTitle(currentLine, chapterUnit) || /^(?:day\s+)?\d+$/i.test(currentTrimmed);
    const isSpecialStart = novelSectionHeaderRegex.test(sectionStart) || specialStartRegex?.test(currentLine.trim()) || (opts.specialStart && previousLine.startsWith(opts.specialStart));
    const startsWithSpecialChar = specialLineStartRegex.test(currentLine) ||
      (!wordSpace && numberStartRegex.test(currentTrimmed)) || /^\d+(?:[)）、]|\.\s)/.test(currentTrimmed);
    const prevEndsWithPunctuation = endsNovelSentence(previousLine) || previousWasEnding ||
      (!wordSpace && numberEndRegex.test(previousLine));

    if (isChapterOrNumber) {
      result.push("\n\n", currentLine, opts.enableIndent ? "\n\n　　" : "\n\n");
    } else if (isSpecialStart || isEnding) {
      result.push("\n\n", currentLine);
    } else if (atParagraphBreak || startsWithSpecialChar || prevEndsWithPunctuation) {
      result.push(opts.enableIndent ? "\n\n　　" : "\n\n", currentLine);
    } else {
      if (!previousWasHeading && wordSpace && !/\s$/.test(previousRaw) && !/^\s/.test(currentLine)) result.push(" ");
      result.push(currentLine);
    }
    previousWasHeading = !!isChapterOrNumber;
    previousWasEnding = isEnding;
    atParagraphBreak = false;
  }

  // 合并章节标题、HTML 断点及段首缩进相邻时产生的重复换行。
  const output = result.join("").replace(/\n{2,}　　\n{2,}　　/g, "\n\n　　").replace(/\n{2,}　　\n{2,}/g, "\n\n");
  return compressNewlines(output, 2).trim();
};

export interface NovelSourceInspection {
  chapters: number;
  hasGarbled: boolean;
}

export const inspectNovelSource = (text: string): NovelSourceInspection => {
  const hasGarbled = text.includes("\uFFFD");
  const unit = detectNovelChapterUnit(textLines(text));
  let chapters = 0;

  for (const line of textLines(text)) {
    if (parseChapterTitle(line, unit)) chapters++;
  }

  return { chapters, hasGarbled };
};
