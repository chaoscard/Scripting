import { isScriptingPro } from "../platform/pro"
import {
  createPageSampleBitmap,
  samplePlateFill,
  type OCRBubble,
  type OrientedRectNorm,
} from "./ocrCanvas"

const HIRAGANA_KATAKANA_RE = /[\u3040-\u309f\u30a0-\u30ff\u30fc]/g
const HANGUL_RE = /[\uac00-\ud7af\u1100-\u11ff]/g
const CJK_RE = /[\u4e00-\u9fff\u3005]/g
const ALPHABETIC_CHAR_RE = /\p{L}/u

export type DetectedLanguage = string | undefined

/**
 * 结合假名/谚文明确特征与 Apple 原生 NaturalLanguage 自动推断源语言（不限语种），
 * 避免系统翻译反复弹窗询问源语言；无法确定时返回 undefined 交由系统翻译自动识别。
 */
export function detectLikelySourceLanguage(sample: string): DetectedLanguage {
  if (!sample) return undefined
  const kanaCount = (sample.match(HIRAGANA_KATAKANA_RE) || []).length
  const hangulCount = (sample.match(HANGUL_RE) || []).length
  const cjkCount = (sample.match(CJK_RE) || []).length
  const totalLetters = (sample.match(/\p{L}/gu) || []).length
  const nonCjkLetters = Math.max(0, totalLetters - kanaCount - hangulCount - cjkCount)

  if (kanaCount >= 1 && kanaCount + cjkCount >= nonCjkLetters) {
    return "ja"
  }
  if (hangulCount >= 1 && hangulCount >= nonCjkLetters) {
    return "ko"
  }

  try {
    if (
      isScriptingPro() &&
      typeof NaturalLanguage !== "undefined" &&
      typeof NaturalLanguage.languageHypotheses === "function"
    ) {
      const hyps = NaturalLanguage.languageHypotheses(sample.slice(0, 2000), {
        maximumCount: 1,
      })
      const top = Array.isArray(hyps) ? hyps[0] : undefined
      if (top && typeof top.confidence === "number" && top.confidence >= 0.5 && top.language) {
        const raw = String(top.language).trim()
        if (raw && raw.toLowerCase() !== "und") {
          return raw
        }
      }
    }
  } catch {}

  return undefined
}

/**
 * 判断一段文本是否需要翻译（纯符号/空白/页码原样保留）
 */
export function needsTranslation(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed) return false
  return ALPHABETIC_CHAR_RE.test(trimmed)
}

export function isSystemTranslationAvailable(): boolean {
  return typeof Translation !== "undefined"
}

const MIN_IMAGE_TRANSLATION_HOST_VERSION = "3.3.0"
const MIN_IMAGE_TRANSLATION_HOST_BUILD = 84

function parseVersionParts(version: string): number[] | null {
  const cleaned = version.trim().replace(/^v/i, "")
  if (!cleaned) return null
  const core = cleaned.split("-")[0]
  const segments = core.split(".")
  if (segments.length === 0) return null
  const nums: number[] = []
  for (const seg of segments) {
    if (!/^\d+$/.test(seg)) return null
    nums.push(Number(seg))
  }
  return nums
}

function compareSemVer(a: number[], b: number[]): number {
  const len = Math.max(a.length, b.length)
  for (let i = 0; i < len; i++) {
    const va = a[i] ?? 0
    const vb = b[i] ?? 0
    if (va !== vb) return va > vb ? 1 : -1
  }
  return 0
}

/**
 * 仅在 Scripting >= 3.3.0 (84)（包含新版 Swift Vision 竖排文本识别能力）时显示图片翻译入口。
 * - 主版本 > 3.3.0（如 3.3.1 / 3.4.0）：直接放行，避免未来版本 Build 号重置导致误拦截；
 * - 主版本 === 3.3.0：要求 Build 号 >= 84；
 * - 主版本 < 3.3.0 或旧版无法读取 Device.appVersion：返回 false。
 */
export function isImageTranslationSupportedByHost(): boolean {
  try {
    const rawVersion = String((Device as any)?.appVersion ?? "").trim()
    const rawBuild = String((Device as any)?.appBuildNumber ?? "").trim()
    const curParts = parseVersionParts(rawVersion)
    const minParts = parseVersionParts(MIN_IMAGE_TRANSLATION_HOST_VERSION)
    if (!curParts || !minParts) return false

    const cmp = compareSemVer(curParts, minParts)
    if (cmp > 0) return true
    if (cmp < 0) return false

    const buildNum = Number.parseInt(rawBuild, 10)
    return Number.isFinite(buildNum) && buildNum >= MIN_IMAGE_TRANSLATION_HOST_BUILD
  } catch {
    return false
  }
}

let rootTranslationHostSingleton: Translation | null = null

/**
 * 全局唯一 Translation 实例：挂载在 App 顶层 RootView 根容器上，全应用共用同一会话。
 * Translation 属于 Scripting PRO 功能，非 PRO 用户不实例化以避免触发宿主内购弹窗。
 */
export function getRootTranslationHost(): Translation | null {
  if (!isScriptingPro() || !isSystemTranslationAvailable()) return null
  if (!rootTranslationHostSingleton) {
    rootTranslationHostSingleton = new Translation()
  }
  return rootTranslationHostSingleton
}

function getDevicePreferredLanguage(): string | undefined {
  try {
    const firstLang = (
      ((Device as any)?.preferredLanguages?.[0] as string | undefined) ||
      ((Device as any)?.systemLocales?.[0] as string | undefined) ||
      ""
    ).trim()
    return firstLang || undefined
  } catch {
    return undefined
  }
}

function normalizeLanguageKey(tag: string | undefined): string | null {
  if (!tag) return null
  const lower = tag.trim().toLowerCase().replace(/_/g, "-")
  if (!lower || lower === "und") return null
  const parts = lower.split("-")
  const primary = parts[0]
  if (primary === "zh") {
    if (parts.includes("hant") || parts.includes("tw") || parts.includes("hk") || parts.includes("mo")) {
      return "zh-hant"
    }
    if (parts.includes("hans") || parts.includes("cn") || parts.includes("sg")) {
      return "zh-hans"
    }
    return "zh"
  }
  return primary
}

function isSameLanguageAndScript(source: string | undefined, target: string | undefined): boolean {
  const s = normalizeLanguageKey(source)
  const t = normalizeLanguageKey(target)
  if (!s || !t) return false
  return s === t
}

/**
 * 调用系统原生离线翻译（通过顶层单一 translationHost 批量调用 translateBatch）
 */
export async function translateTextsLocally(
  texts: string[],
  options?: {
    source?: string
    target?: string
    batchSize?: number
    onBatchProgress?: (done: number, total: number) => void
    isCancelled?: () => boolean
  }
): Promise<string[]> {
  if (texts.length === 0) return []
  if (!isScriptingPro()) {
    throw new Error("翻译需要 Scripting PRO 会员")
  }
  if (!isSystemTranslationAvailable()) {
    throw new Error("当前环境暂不支持翻译")
  }

  const host = getRootTranslationHost() ?? Translation.shared
  const explicitTarget = options?.target
  const batchSize = Math.max(1, Math.min(120, options?.batchSize ?? 100))
  const combinedSample = texts.join("\n").slice(0, 6000)
  const detected = options?.source ?? detectLikelySourceLanguage(combinedSample)

  const effectiveTarget = explicitTarget ?? getDevicePreferredLanguage()
  if (isSameLanguageAndScript(detected, effectiveTarget)) {
    return [...texts]
  }

  const translatableIndices: number[] = []
  const translatableTexts: string[] = []
  for (let i = 0; i < texts.length; i++) {
    if (needsTranslation(texts[i])) {
      translatableIndices.push(i)
      translatableTexts.push(texts[i])
    }
  }

  const output = [...texts]
  if (translatableTexts.length === 0) {
    return output
  }

  const total = translatableTexts.length
  for (let start = 0; start < total; start += batchSize) {
    if (options?.isCancelled?.()) {
      throw new Error("翻译已取消")
    }
    if (start > 0) {
      await new Promise<void>((resolve) => {
        setTimeout(() => resolve(), 150)
      })
      if (options?.isCancelled?.()) {
        throw new Error("翻译已取消")
      }
    }
    const slice = translatableTexts.slice(start, start + batchSize)
    let translatedSlice: string[]
    try {
      translatedSlice = await host.translateBatch({
        texts: slice,
        ...(detected ? { source: detected } : {}),
        ...(explicitTarget ? { target: explicitTarget } : {}),
      })
    } catch (err: any) {
      console.error("[LocalTranslate] translateBatch error:", err?.message ?? err)
      throw err
    }
    for (let j = 0; j < slice.length; j++) {
      const origIndex = translatableIndices[start + j]
      const res = translatedSlice[j]
      if (typeof res === "string" && res.trim()) {
        output[origIndex] = res.trim()
      }
    }
    options?.onBatchProgress?.(Math.min(total, start + slice.length), total)
  }

  return output
}

export type NovelTranslationMode = "original" | "translated" | "bilingual"

export type NovelChunkTranslationEntry =
  | { kind: "text"; paragraphs: string[] }
  | { kind: "chapter"; title: string }

export type NovelChunkTranslationMap = Record<string, NovelChunkTranslationEntry>

/**
 * 清理单段小说中的 Pixiv 行内标记（保留汉字去掉假名注音、剥离加粗/斜体/着重号壳），
 * 供系统离线翻译引擎获得更准确的自然语句输入。
 */
export function stripPixivNovelMarkup(raw: string): string {
  if (!raw) return ""
  return raw
    .replace(/\[\[rb:\s*([^\r\n>]+?)\s*(?:>|&gt;)\s*[^\r\n\]]+?\]\]/gi, "$1")
    .replace(/\[\[emphasismark:\s*([^\r\n>]+?)(?:\s*(?:>|&gt;)[^\r\n\]]+?)?\]\]/gi, "$1")
    .replace(/\[\[jumpuri:\s*([^\r\n>]+?)\s*(?:>|&gt;)\s*[^\r\n\]]+?\]\]/gi, "$1")
    .replace(/(?:\[{1,2}|［{1,2})\s*[bBiI]\s*[:：]\s*([^\r\n\]］]+?)\s*(?:\]{1,2}|］{1,2})/g, "$1")
    .trim()
}

export interface ExtractedImageBubble {
  /** [ymin, xmin, ymax, xmax]，左上原点归一化到 0~1000 */
  box_2d: [number, number, number, number]
  textRect: OrientedRectNorm
  lineHeightNorm: number
  fillMode: "background" | "plate"
  fillColor?: string
  textColor: string
  original: string
}

interface TopLeftPoint {
  x: number
  y: number
}

interface TextLineBlock {
  text: string
  /** 像素坐标四角：[topLeft, topRight, bottomRight, bottomLeft] */
  pts: [TopLeftPoint, TopLeftPoint, TopLeftPoint, TopLeftPoint]
  centerX: number
  centerY: number
  /** 沿单行阅读方向的角度（弧度，左上原点坐标系下顺时针为正） */
  radian: number
  angleDeg: number
  width: number
  height: number
  /** 是否为高>宽的直立竖排列（此时主轴沿竖直方向） */
  uprightVertical: boolean
}

const MINIMUM_ANGLE_TOLERANCE_DEG = 5.0
const MINIMUM_OVERLAP_SHARE = 0.5
const MINIMUM_AREA_OVERLAP_SHARE = 0.5
const MAXIMUM_PLATE_ANGLE_RAD = Math.PI / 4

function dist2D(a: TopLeftPoint, b: TopLeftPoint): number {
  return Math.hypot(b.x - a.x, b.y - a.y)
}

function medianOfNumbers(values: number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

function isCjkChar(ch: string): boolean {
  if (!ch) return false
  const code = ch.charCodeAt(0)
  return (
    (code >= 0x3000 && code <= 0x30ff) ||
    (code >= 0x31f0 && code <= 0x31ff) ||
    (code >= 0x3400 && code <= 0x9fff) ||
    (code >= 0xff00 && code <= 0xffef)
  )
}

function isLetterChar(ch: string): boolean {
  return /[A-Za-z\u00c0-\u024f\u0400-\u04ff]/.test(ch)
}

function isUpperChar(ch: string): boolean {
  return ch !== ch.toLowerCase() && ch === ch.toUpperCase()
}

/**
 * 段落行文本合并：压缩多余空白、处理跨行连字符断词、CJK 相邻不插空格、其余插单空格。
 */
function joinParagraphLines(lines: string[]): string {
  let result = ""
  for (const raw of lines) {
    const line = raw.trim().replace(/\s+/g, " ")
    if (!line) continue
    if (!result) {
      result = line
      continue
    }
    const last = result[result.length - 1]
    const prev = result.length >= 2 ? result[result.length - 2] : ""
    const first = line[0]
    if ((last === "-" || last === "\u2010") && prev && isLetterChar(prev) && isLetterChar(first)) {
      if (isUpperChar(prev) === isUpperChar(first)) {
        result = result.slice(0, -1)
      }
      result += line
    } else if (isCjkChar(last) && isCjkChar(first)) {
      result += line
    } else {
      result += " " + line
    }
  }
  return result
}

function normalizeForCompare(text: string): string {
  return text
    .trim()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
}

export function isMeaningfulTranslation(source: string, translated: string): boolean {
  const clean = (translated || "").trim()
  if (!clean) return false
  return normalizeForCompare(clean) !== normalizeForCompare(source || "")
}

function buildLineBlock(
  candidate: RecognizedText,
  imgW: number,
  imgH: number
): TextLineBlock | null {
  const text = (candidate.content || "").trim()
  if (!text) return null

  let tl: TopLeftPoint
  let tr: TopLeftPoint
  let br: TopLeftPoint
  let bl: TopLeftPoint

  const corners = candidate.corners
  if (corners?.topLeft && corners?.topRight && corners?.bottomRight && corners?.bottomLeft) {
    tl = { x: corners.topLeft.x * imgW, y: (1 - corners.topLeft.y) * imgH }
    tr = { x: corners.topRight.x * imgW, y: (1 - corners.topRight.y) * imgH }
    br = { x: corners.bottomRight.x * imgW, y: (1 - corners.bottomRight.y) * imgH }
    bl = { x: corners.bottomLeft.x * imgW, y: (1 - corners.bottomLeft.y) * imgH }
  } else {
    const b = candidate.boundingBox
    const x1 = b.x * imgW
    const x2 = (b.x + b.width) * imgW
    const y1 = (1 - (b.y + b.height)) * imgH
    const y2 = (1 - b.y) * imgH
    tl = { x: x1, y: y1 }
    tr = { x: x2, y: y1 }
    br = { x: x2, y: y2 }
    bl = { x: x1, y: y2 }
  }

  const pts: [TopLeftPoint, TopLeftPoint, TopLeftPoint, TopLeftPoint] = [tl, tr, br, bl]
  const centerX = (tl.x + tr.x + br.x + bl.x) / 4
  const centerY = (tl.y + tr.y + br.y + bl.y) / 4

  const wTop = Math.max(1, (dist2D(tl, tr) + dist2D(bl, br)) / 2)
  const hSide = Math.max(1, (dist2D(tl, bl) + dist2D(tr, br)) / 2)
  const uprightVertical = hSide > wTop * 1.35 && text.length >= 2

  const radian = uprightVertical
    ? Math.atan2(bl.y - tl.y, bl.x - tl.x)
    : Math.atan2(tr.y - tl.y, tr.x - tl.x)
  const angleDeg = (radian * 180) / Math.PI
  const width = uprightVertical ? hSide : wTop
  const height = uprightVertical ? wTop : hSide

  return {
    text,
    pts,
    centerX,
    centerY,
    radian,
    angleDeg,
    width,
    height,
    uprightVertical,
  }
}

function angleDiffDeg(a: number, b: number): number {
  const diff = Math.abs(a - b) % 360
  return Math.min(diff, 360 - diff)
}

function angleUncertaintyDeg(block: TextLineBlock): number {
  if (block.width <= 0) return 90
  return (Math.atan(block.height / block.width) * 180) / Math.PI
}

function projectExtent(pts: TopLeftPoint[], cosA: number, sinA: number): [number, number] {
  let minV = Infinity
  let maxV = -Infinity
  for (const p of pts) {
    const v = p.x * cosA + p.y * sinA
    if (v < minV) minV = v
    if (v > maxV) maxV = v
  }
  return [minV, maxV]
}

function overlapShareAlong(first: TextLineBlock, second: TextLineBlock): number {
  const cosA = Math.cos(first.radian)
  const sinA = Math.sin(first.radian)
  const [fMin, fMax] = projectExtent(first.pts, cosA, sinA)
  const [sMin, sMax] = projectExtent(second.pts, cosA, sinA)
  const overlap = Math.min(fMax, sMax) - Math.max(fMin, sMin)
  const shorter = Math.min(fMax - fMin, sMax - sMin)
  return shorter > 0 ? overlap / shorter : 0
}

function expandBlockHalfHeight(block: TextLineBlock): TopLeftPoint[] {
  // 垂直于阅读主轴的单位法向量，向外各扩 0.5 倍行高
  const nx = -Math.sin(block.radian)
  const ny = Math.cos(block.radian)
  const half = block.height * 0.5
  return block.pts.map((p) => {
    const side = (p.x - block.centerX) * nx + (p.y - block.centerY) * ny >= 0 ? 1 : -1
    return {
      x: p.x + nx * half * side,
      y: p.y + ny * half * side,
    }
  })
}

function polygonsIntersectingSAT(lhs: TopLeftPoint[], rhs: TopLeftPoint[]): boolean {
  if (lhs.length === 0 || rhs.length === 0) return false
  for (const poly of [lhs, rhs]) {
    for (let i = 0; i < poly.length; i++) {
      const p1 = poly[i]
      const p2 = poly[(i + 1) % poly.length]
      const bx = p2.y - p1.y
      const by = p1.x - p2.x
      let minA = Infinity
      let maxA = -Infinity
      for (const p of lhs) {
        const proj = bx * p.x + by * p.y
        if (proj < minA) minA = proj
        if (proj > maxA) maxA = proj
      }
      let minB = Infinity
      let maxB = -Infinity
      for (const p of rhs) {
        const proj = bx * p.x + by * p.y
        if (proj < minB) minB = proj
        if (proj > maxB) maxB = proj
      }
      if (maxA < minB || maxB < minA) return false
    }
  }
  return true
}

function linesBelongTogether(first: TextLineBlock, second: TextLineBlock): boolean {
  const diff = angleDiffDeg(first.angleDeg, second.angleDeg)
  const tol = Math.max(
    MINIMUM_ANGLE_TOLERANCE_DEG,
    angleUncertaintyDeg(first),
    angleUncertaintyDeg(second)
  )
  if (diff >= tol) return false

  const minH = Math.min(first.height, second.height)
  if (Math.abs(first.height - second.height) >= minH / 2) return false

  if (overlapShareAlong(first, second) < MINIMUM_OVERLAP_SHARE) return false

  return polygonsIntersectingSAT(
    expandBlockHalfHeight(first),
    expandBlockHalfHeight(second)
  )
}

function passageAreaOf(lines: TextLineBlock[], radian: number): {
  alongMin: number
  alongMax: number
  acrossMin: number
  acrossMax: number
  size: number
} {
  const cosA = Math.cos(radian)
  const sinA = Math.sin(radian)
  let alongMin = Infinity
  let alongMax = -Infinity
  let acrossMin = Infinity
  let acrossMax = -Infinity
  for (const line of lines) {
    for (const p of line.pts) {
      const along = p.x * cosA + p.y * sinA
      const across = -p.x * sinA + p.y * cosA
      if (along < alongMin) alongMin = along
      if (along > alongMax) alongMax = along
      if (across < acrossMin) acrossMin = across
      if (across > acrossMax) acrossMax = across
    }
  }
  const size = Math.max(0, alongMax - alongMin) * Math.max(0, acrossMax - acrossMin)
  return { alongMin, alongMax, acrossMin, acrossMax, size }
}

function passagesAreOne(first: TextLineBlock[], second: TextLineBlock[]): boolean {
  const longest = (lines: TextLineBlock[]) =>
    lines.reduce((best, cur) => (cur.width > best.width ? cur : best), lines[0])
  const l1 = longest(first)
  const l2 = longest(second)
  if (!l1 || !l2) return false
  if (angleDiffDeg(l1.angleDeg, l2.angleDeg) >= MINIMUM_ANGLE_TOLERANCE_DEG) return false

  const a1 = passageAreaOf(first, l1.radian)
  const a2 = passageAreaOf(second, l1.radian)
  const smaller = Math.min(a1.size, a2.size)
  if (smaller <= 0) return false
  const sharedAlong = Math.max(0, Math.min(a1.alongMax, a2.alongMax) - Math.max(a1.alongMin, a2.alongMin))
  const sharedAcross = Math.max(0, Math.min(a1.acrossMax, a2.acrossMax) - Math.max(a1.acrossMin, a2.acrossMin))
  return sharedAlong * sharedAcross >= MINIMUM_AREA_OVERLAP_SHARE * smaller
}

function sortLinesInPassage(lines: TextLineBlock[]): TextLineBlock[] {
  if (lines.length <= 1) return lines
  const ref = lines[0]
  const isVerticalAxis = ref.uprightVertical || Math.abs(Math.sin(ref.radian)) > 0.72
  if (isVerticalAxis) {
    // 竖排文本：日式右到左阅读顺序，同列从上到下
    return [...lines].sort((a, b) => (b.centerX - a.centerX) || (a.centerY - b.centerY))
  }
  const cosA = Math.cos(ref.radian)
  const sinA = Math.sin(ref.radian)
  return [...lines].sort((a, b) => {
    const da = -a.centerX * sinA + a.centerY * cosA
    const db = -b.centerX * sinA + b.centerY * cosA
    return da - db
  })
}

function groupLinesToBubbles(
  blocks: TextLineBlock[],
  image: UIImage
): ExtractedImageBubble[] {
  if (blocks.length === 0) return []
  const imgW = image.width
  const imgH = image.height

  // 1. 并查集聚合相邻同行块
  const parent = blocks.map((_, i) => i)
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]]
      i = parent[i]
    }
    return i
  }
  for (let i = 0; i < blocks.length; i++) {
    for (let j = i + 1; j < blocks.length; j++) {
      if (linesBelongTogether(blocks[i], blocks[j])) {
        const ra = find(i)
        const rb = find(j)
        if (ra !== rb) parent[rb] = ra
      }
    }
  }

  const order: number[] = []
  const grouped = new Map<number, TextLineBlock[]>()
  for (let i = 0; i < blocks.length; i++) {
    const r = find(i)
    if (!grouped.has(r)) {
      order.push(r)
      grouped.set(r, [blocks[i]])
    } else {
      grouped.get(r)!.push(blocks[i])
    }
  }
  const passages = order.map((r) => grouped.get(r)!)

  // 2. 重叠段落二次合并（避免小字重复检出导致叠字）
  let merged = true
  while (merged) {
    merged = false
    outer: for (let i = 0; i < passages.length; i++) {
      for (let j = i + 1; j < passages.length; j++) {
        if (passagesAreOne(passages[i], passages[j])) {
          passages[i] = passages[i].concat(passages[j])
          passages.splice(j, 1)
          merged = true
          break outer
        }
      }
    }
  }

  // 3. 一次性降采样位图用于全页气泡无痕采色
  const sampleBitmap = createPageSampleBitmap(image)
  const result: ExtractedImageBubble[] = []

  for (const rawLines of passages) {
    const lines = sortLinesInPassage(rawLines)
    const original = joinParagraphLines(lines.map((l) => l.text))
    if (!needsTranslation(original)) continue

    // 计算段落旋转框：倾角 <= 45° 沿原角度排版，更陡峭（如竖排 CJK）归零水平排版
    let sumSin = 0
    let sumCos = 0
    for (const line of lines) {
      sumSin += Math.sin(line.radian)
      sumCos += Math.cos(line.radian)
    }
    const meanAngle = Math.atan2(sumSin, sumCos)
    const angle = Math.abs(meanAngle) <= MAXIMUM_PLATE_ANGLE_RAD ? meanAngle : 0
    const cosA = Math.cos(angle)
    const sinA = Math.sin(angle)

    let left = Infinity
    let right = -Infinity
    let top = Infinity
    let bottom = -Infinity
    let minX = Infinity
    let maxX = -Infinity
    let minY = Infinity
    let maxY = -Infinity

    for (const line of lines) {
      for (const p of line.pts) {
        const along = p.x * cosA + p.y * sinA
        const across = -p.x * sinA + p.y * cosA
        if (along < left) left = along
        if (along > right) right = along
        if (across < top) top = across
        if (across > bottom) bottom = across
        if (p.x < minX) minX = p.x
        if (p.x > maxX) maxX = p.x
        if (p.y < minY) minY = p.y
        if (p.y > maxY) maxY = p.y
      }
    }

    const rectW = right - left
    const rectH = bottom - top
    const lineHeightPx = medianOfNumbers(lines.map((l) => l.height))
    if (rectW <= 1 || rectH <= 1 || lineHeightPx <= 1) continue

    const midAlong = (left + right) / 2
    const midAcross = (top + bottom) / 2
    const cxPx = cosA * midAlong - sinA * midAcross
    const cyPx = sinA * midAlong + cosA * midAcross

    const textRect: OrientedRectNorm = {
      cx: cxPx / imgW,
      cy: cyPx / imgH,
      w: rectW / imgW,
      h: rectH / imgH,
      angle,
    }
    const lineHeightNorm = lineHeightPx / imgH
    const sampled = samplePlateFill(sampleBitmap, textRect, lineHeightNorm)

    const padX = lineHeightPx * 0.3
    const padY = lineHeightPx * 0.3
    const xmin = Math.max(0, Math.min(1000, Math.round(((minX - padX) / imgW) * 1000)))
    const xmax = Math.max(0, Math.min(1000, Math.round(((maxX + padX) / imgW) * 1000)))
    const ymin = Math.max(0, Math.min(1000, Math.round(((minY - padY) / imgH) * 1000)))
    const ymax = Math.max(0, Math.min(1000, Math.round(((maxY + padY) / imgH) * 1000)))
    if (xmax - xmin < 6 || ymax - ymin < 6) continue

    result.push({
      box_2d: [ymin, xmin, ymax, xmax],
      textRect,
      lineHeightNorm,
      fillMode: sampled.fillMode,
      fillColor: sampled.fillColor,
      textColor: sampled.textColor,
      original,
    })
  }

  result.sort((a, b) => a.box_2d[0] - b.box_2d[0] || b.box_2d[1] - a.box_2d[1])
  return result
}

/**
 * 使用新版 Scripting Swift Vision（默认最高 Revision + 自动语种检测 + 精确 corners）
 * 提取图片文字，聚类为自然段落并采样周围背景色。
 */
export async function extractImageBubbles(
  filePath: string,
  options?: {
    recognitionLanguages?: string[]
    isCancelled?: () => boolean
  }
): Promise<ExtractedImageBubble[]> {
  if (options?.isCancelled?.()) return []
  const image = UIImage.fromFile(filePath)
  if (!image || image.width <= 0 || image.height <= 0) {
    throw new Error("图片加载失败")
  }

  const reqOptions: Vision.TextRequestOptions & Vision.AnalysisOrientationOptions = {
    recognitionLevel: "accurate",
    usesLanguageCorrection: true,
  }
  if (options?.recognitionLanguages && options.recognitionLanguages.length > 0) {
    reqOptions.recognitionLanguages = options.recognitionLanguages
  } else {
    reqOptions.automaticallyDetectsLanguage = true
  }

  const res = await Vision.recognizeText(image, reqOptions)
  if (options?.isCancelled?.()) return []

  const lineBlocks: TextLineBlock[] = []
  for (const candidate of res.candidates || []) {
    const block = buildLineBlock(candidate, image.width, image.height)
    if (block) lineBlocks.push(block)
  }

  return groupLinesToBubbles(lineBlocks, image)
}

export async function extractAndTranslateImageBubbles(
  filePath: string,
  options?: {
    recognitionLanguages?: string[]
    source?: string
    target?: string
    isCancelled?: () => boolean
  }
): Promise<OCRBubble[]> {
  const extracted = await extractImageBubbles(filePath, {
    recognitionLanguages: options?.recognitionLanguages,
    isCancelled: options?.isCancelled,
  })
  if (extracted.length === 0 || options?.isCancelled?.()) {
    return []
  }

  const originals = extracted.map((b) => b.original)
  const translated = await translateTextsLocally(originals, {
    source: options?.source,
    target: options?.target,
    isCancelled: options?.isCancelled,
  })
  if (options?.isCancelled?.()) return []

  const bubbles: OCRBubble[] = []
  for (let i = 0; i < extracted.length; i++) {
    const b = extracted[i]
    const tr = translated[i] || ""
    if (!isMeaningfulTranslation(b.original, tr)) continue
    bubbles.push({
      box_2d: b.box_2d,
      textRect: b.textRect,
      lineHeightNorm: b.lineHeightNorm,
      fillMode: b.fillMode,
      fillColor: b.fillColor,
      textColor: b.textColor,
      original: b.original,
      translation: tr.trim(),
    })
  }
  return bubbles
}
