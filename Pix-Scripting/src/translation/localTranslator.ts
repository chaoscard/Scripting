import type { OCRBubble } from "./ocrCanvas"

const HIRAGANA_KATAKANA_RE = /[\u3040-\u309f\u30a0-\u30ff\u30fc]/g
const HANGUL_RE = /[\uac00-\ud7af\u1100-\u11ff]/g
const CJK_RE = /[\u4e00-\u9fff\u3005]/g
const LATIN_RE = /[A-Za-z\uff21-\uff3a\uff41-\uff5a]/g
// 包含假名、长音符、汉字、叠字号、韩文、半/全角字母数字
const MEANINGFUL_CHAR_RE = /[\u3040-\u30ff\u30fc\u3005\u4e00-\u9fff\uac00-\ud7afA-Za-z0-9\uff10-\uff19\uff21-\uff3a\uff41-\uff5a]/

export type DetectedLanguage = "ja" | "ko" | "en" | "zh" | undefined

/**
 * 基于字符分布推断 ISO 639-1 源语言代码（面向 Pixiv 常见日/韩/英场景，
 * 减少系统翻译反复弹窗询问源语言，并避免纯中文触发同语种翻译错误）。
 */
export function detectLikelySourceLanguage(sample: string): DetectedLanguage {
  if (!sample) return undefined
  const kanaCount = (sample.match(HIRAGANA_KATAKANA_RE) || []).length
  const hangulCount = (sample.match(HANGUL_RE) || []).length
  const cjkCount = (sample.match(CJK_RE) || []).length
  const latinCount = (sample.match(LATIN_RE) || []).length

  if (kanaCount >= 1 && kanaCount + cjkCount >= latinCount) {
    return "ja"
  }
  if (hangulCount >= 1 && hangulCount >= latinCount) {
    return "ko"
  }
  if (latinCount >= 3 && latinCount > cjkCount * 2) {
    return "en"
  }
  if (cjkCount >= 2 && kanaCount === 0 && hangulCount === 0 && latinCount < 4) {
    return "zh"
  }
  return undefined
}

/**
 * 判断一段文本是否需要翻译（纯符号/空白原样保留）
 */
export function needsTranslation(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed) return false
  return MEANINGFUL_CHAR_RE.test(trimmed)
}

export function isSystemTranslationAvailable(): boolean {
  return typeof Translation !== "undefined"
}

let rootTranslationHostSingleton: Translation | null = null

/**
 * 严格遵循官方 translationHost 最佳实践的全局唯一 Translation 实例：
 * 挂载在 App 顶层 RootView 根容器上，全应用共用同一实例，避免多实例与子页面重渲染冲突。
 */
export function getRootTranslationHost(): Translation | null {
  if (!isSystemTranslationAvailable()) return null
  if (!rootTranslationHostSingleton) {
    rootTranslationHostSingleton = new Translation()
  }
  return rootTranslationHostSingleton
}

/**
 * 判断当前设备首选语言是否为中文
 */
function isDevicePreferredLanguageChinese(): boolean {
  try {
    const firstLang = (
      ((Device as any)?.preferredLanguages?.[0] as string | undefined) ||
      ((Device as any)?.systemLocales?.[0] as string | undefined) ||
      ""
    ).toLowerCase()
    return firstLang.startsWith("zh")
  } catch {
    return false
  }
}

/**
 * 调用 iOS 18+ 系统原生翻译（按官方文档通过顶层 translationHost 实例执行 translateBatch）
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
  if (!isSystemTranslationAvailable()) {
    throw new Error("当前系统版本不支持本地翻译（需要 iOS 18 或更高版本）")
  }

  const host = getRootTranslationHost() ?? Translation.shared
  const explicitTarget = options?.target
  const batchSize = Math.max(1, Math.min(120, options?.batchSize ?? 100))
  const combinedSample = texts.join("\n").slice(0, 6000)
  const detected = options?.source ?? detectLikelySourceLanguage(combinedSample)

  // 源文本与目标语言均为中文时直接返回原文，避免同语种翻译报错
  const targetIsChinese = explicitTarget
    ? explicitTarget.toLowerCase().startsWith("zh")
    : isDevicePreferredLanguageChinese()
  if (detected === "zh" && targetIsChinese) {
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
      // 分批调用之间短暂让出主线程，避免 SwiftUI .translationTask 重入冲突
      await new Promise<void>((resolve) => {
        setTimeout(() => resolve(), 150)
      })
      if (options?.isCancelled?.()) {
        throw new Error("翻译已取消")
      }
    }
    const slice = translatableTexts.slice(start, start + batchSize)
    // 按官方文档：省略 target 时由系统根据 Device.preferredLanguages 和 source 自动选择目标语言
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

interface RawTextBox {
  text: string
  confidence: number
  xmin: number
  ymin: number
  xmax: number
  ymax: number
  w: number
  h: number
  cx: number
  cy: number
  vertical: boolean
  /** 通道优先级：0 = 物理裁剪独立高清子图，1 = 原图全图/ROI，2 = 锐化/反色预处理图 */
  passPriority: number
}

function boxesTouchOrOverlap(
  a: { xmin: number; ymin: number; xmax: number; ymax: number },
  b: { xmin: number; ymin: number; xmax: number; ymax: number }
): boolean {
  return a.xmin <= b.xmax && a.xmax >= b.xmin && a.ymin <= b.ymax && a.ymax >= b.ymin
}

function intersectionArea(
  a: { xmin: number; ymin: number; xmax: number; ymax: number },
  b: { xmin: number; ymin: number; xmax: number; ymax: number }
): number {
  const ix = Math.max(0, Math.min(a.xmax, b.xmax) - Math.max(a.xmin, b.xmin))
  const iy = Math.max(0, Math.min(a.ymax, b.ymax) - Math.max(a.ymin, b.ymin))
  return ix * iy
}

function textOverlapRatio(a: string, b: string): number {
  const sa = a.replace(/\s+/g, "")
  const sb = b.replace(/\s+/g, "")
  if (!sa || !sb) return 0
  if (sa === sb || sa.includes(sb) || sb.includes(sa)) return 1
  const setB = new Set(sb)
  let shared = 0
  for (const ch of sa) {
    if (setB.has(ch)) shared++
  }
  return shared / Math.min(sa.length, sb.length)
}

function scoreBoxQuality(box: RawTextBox): number {
  const cleanLen = box.text.replace(/\s+/g, "").length
  const priorityBonus = box.passPriority === 0 ? 0.6 : box.passPriority === 1 ? 0.3 : 0
  return cleanLen * 1.5 + box.confidence * 2.5 + priorityBonus
}

/**
 * 文字感知的保守去重：
 * 1) 几何高度重合（IoU >= 0.52）判为同一行文字；
 * 2) 当小框大比例落入大框时，仅在尺寸相近（面积比 <= 2.6）或文字确有重合时才去重，
 *    彻底避免某通道误出宽大框把内部精准识别的竖排文字吞掉。
 */
function deduplicateRawTextBoxes(rawBoxes: RawTextBox[]): RawTextBox[] {
  if (rawBoxes.length <= 1) return rawBoxes
  const ordered = [...rawBoxes].sort((a, b) => scoreBoxQuality(b) - scoreBoxQuality(a))
  const kept: RawTextBox[] = []

  for (const cand of ordered) {
    const areaC = Math.max(1, cand.w * cand.h)
    let isDup = false

    for (const existing of kept) {
      const inter = intersectionArea(cand, existing)
      if (inter <= 0) continue

      const areaE = Math.max(1, existing.w * existing.h)
      const union = areaC + areaE - inter
      const iou = inter / Math.max(1, union)
      const overlapOnCand = inter / areaC
      const overlapOnExisting = inter / areaE
      const areaRatio = Math.max(areaC, areaE) / Math.min(areaC, areaE)

      if (iou >= 0.52) {
        isDup = true
        break
      }
      if (overlapOnCand >= 0.78 || overlapOnExisting >= 0.82) {
        if (areaRatio <= 2.6 || textOverlapRatio(cand.text, existing.text) >= 0.4) {
          isDup = true
          break
        }
      }
    }

    if (!isDup) {
      kept.push(cand)
    }
  }

  return kept
}

function expandForClustering(box: RawTextBox): {
  xmin: number
  ymin: number
  xmax: number
  ymax: number
} {
  if (box.vertical) {
    // 竖排漫画气泡：列与列横向间距约 0.6~1.1 个字宽，上下留较小余量避免跨气泡合并
    const charW = Math.max(12, Math.min(box.w, 60))
    const padX = Math.max(18, Math.min(48, charW * 0.92))
    const padY = Math.max(12, Math.min(30, charW * 0.55))
    return {
      xmin: box.xmin - padX,
      xmax: box.xmax + padX,
      ymin: box.ymin - padY,
      ymax: box.ymax + padY,
    }
  }
  // 横排/单字框：纵向留足余量便于同列竖排单字聚合成列
  const lineH = Math.max(12, Math.min(box.h, 55))
  const padX = Math.max(12, Math.min(36, lineH * 0.65))
  const padY = Math.max(14, Math.min(42, lineH * 0.85))
  return {
    xmin: box.xmin - padX,
    xmax: box.xmax + padX,
    ymin: box.ymin - padY,
    ymax: box.ymax + padY,
  }
}

function shouldMergeTextBoxes(a: RawTextBox, b: RawTextBox): boolean {
  const ea = expandForClustering(a)
  const eb = expandForClustering(b)
  if (!boxesTouchOrOverlap(ea, eb)) return false

  // 竖排块之间要求有纵向重叠（或紧贴），防止上下两个独立气泡误合并
  if (a.vertical && b.vertical) {
    const overlapY = Math.min(a.ymax, b.ymax) - Math.max(a.ymin, b.ymin)
    const minH = Math.min(a.h, b.h)
    return overlapY > -Math.max(22, minH * 0.3)
  }

  // 横排块之间要求有横向重叠，防止左右两个独立气泡误合并
  if (!a.vertical && !b.vertical) {
    const overlapX = Math.min(a.xmax, b.xmax) - Math.max(a.xmin, b.xmin)
    const minW = Math.min(a.w, b.w)
    return overlapX > -Math.max(20, minW * 0.25)
  }

  // 异向块（如气泡内极短的单字被判为正方形非竖排）：较小膨胀相交即合并
  const tightPad = 18
  return boxesTouchOrOverlap(
    {
      xmin: a.xmin - tightPad,
      xmax: a.xmax + tightPad,
      ymin: a.ymin - tightPad,
      ymax: a.ymax + tightPad,
    },
    {
      xmin: b.xmin - tightPad,
      xmax: b.xmax + tightPad,
      ymin: b.ymin - tightPad,
      ymax: b.ymax + tightPad,
    }
  )
}

function toRawTextBoxes(
  candidates: RecognizedText[],
  passPriority: number,
  minConfidence: number
): RawTextBox[] {
  const boxes: RawTextBox[] = []
  for (const item of candidates) {
    const content = (item.content || "").trim()
    if (!content || !MEANINGFUL_CHAR_RE.test(content)) continue
    const confidence = typeof item.confidence === "number" ? item.confidence : 0.5
    if (confidence < minConfidence) continue
    const b = item.boundingBox
    if (!b || b.width <= 0 || b.height <= 0) continue

    const xmin = Math.max(0, Math.min(1000, b.x * 1000))
    const xmax = Math.max(0, Math.min(1000, (b.x + b.width) * 1000))
    // Vision 原点在左下，转换为 Canvas 左上原点
    const ymin = Math.max(0, Math.min(1000, (1 - (b.y + b.height)) * 1000))
    const ymax = Math.max(0, Math.min(1000, (1 - b.y) * 1000))
    const w = xmax - xmin
    const h = ymax - ymin
    if (w <= 0 || h <= 0) continue

    boxes.push({
      text: content,
      confidence,
      xmin,
      ymin,
      xmax,
      ymax,
      w,
      h,
      cx: (xmin + xmax) / 2,
      cy: (ymin + ymax) / 2,
      vertical: h > w * 1.15,
      passPriority,
    })
  }
  return boxes
}

/**
 * 将带纯白留白边的物理裁剪子图中的 Vision 候选框，精确映射回整张原图 0..1000（左上原点）坐标系。
 */
function mapCroppedCandidatesToFullImage(
  candidates: RecognizedText[],
  cropRectPx: { x: number; y: number; w: number; h: number },
  padPx: number,
  fullWidth: number,
  fullHeight: number,
  passPriority: number,
  minConfidence: number
): RawTextBox[] {
  const tileW = cropRectPx.w + padPx * 2
  const tileH = cropRectPx.h + padPx * 2
  const boxes: RawTextBox[] = []

  for (const item of candidates) {
    const content = (item.content || "").trim()
    if (!content || !MEANINGFUL_CHAR_RE.test(content)) continue
    const confidence = typeof item.confidence === "number" ? item.confidence : 0.5
    if (confidence < minConfidence) continue
    const b = item.boundingBox
    if (!b || b.width <= 0 || b.height <= 0) continue

    // 子图 Vision 左下原点 -> 子图左上原点像素坐标
    const localLeft = b.x * tileW - padPx
    const localRight = (b.x + b.width) * tileW - padPx
    const localTop = (1 - (b.y + b.height)) * tileH - padPx
    const localBottom = (1 - b.y) * tileH - padPx

    const fullLeft = Math.max(0, Math.min(fullWidth, cropRectPx.x + localLeft))
    const fullRight = Math.max(0, Math.min(fullWidth, cropRectPx.x + localRight))
    const fullTop = Math.max(0, Math.min(fullHeight, cropRectPx.y + localTop))
    const fullBottom = Math.max(0, Math.min(fullHeight, cropRectPx.y + localBottom))

    const xmin = (fullLeft / fullWidth) * 1000
    const xmax = (fullRight / fullWidth) * 1000
    const ymin = (fullTop / fullHeight) * 1000
    const ymax = (fullBottom / fullHeight) * 1000
    const w = xmax - xmin
    const h = ymax - ymin
    if (w <= 0.5 || h <= 0.5) continue

    boxes.push({
      text: content,
      confidence,
      xmin,
      ymin,
      xmax,
      ymax,
      w,
      h,
      cx: (xmin + xmax) / 2,
      cy: (ymin + ymax) / 2,
      vertical: h > w * 1.15,
      passPriority,
    })
  }
  return boxes
}

function clusterRawBoxesToBubbles(rawBoxes: RawTextBox[]): Array<{
  box_2d: [number, number, number, number]
  shape: "ellipse" | "round_rect"
  original: string
}> {
  const boxes = deduplicateRawTextBoxes(rawBoxes)
  if (boxes.length === 0) return []

  const parent = boxes.map((_, i) => i)
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]]
      i = parent[i]
    }
    return i
  }
  const unite = (a: number, b: number) => {
    const ra = find(a)
    const rb = find(b)
    if (ra !== rb) parent[ra] = rb
  }

  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      if (shouldMergeTextBoxes(boxes[i], boxes[j])) {
        unite(i, j)
      }
    }
  }

  const groups = new Map<number, RawTextBox[]>()
  for (let i = 0; i < boxes.length; i++) {
    const root = find(i)
    const list = groups.get(root)
    if (list) list.push(boxes[i])
    else groups.set(root, [boxes[i]])
  }

  const result: Array<{
    box_2d: [number, number, number, number]
    shape: "ellipse" | "round_rect"
    original: string
  }> = []

  for (const group of groups.values()) {
    let verticalVotes = 0
    let xmin = 1000
    let ymin = 1000
    let xmax = 0
    let ymax = 0
    for (const box of group) {
      if (box.vertical) verticalVotes++
      if (box.xmin < xmin) xmin = box.xmin
      if (box.ymin < ymin) ymin = box.ymin
      if (box.xmax > xmax) xmax = box.xmax
      if (box.ymax > ymax) ymax = box.ymax
    }

    const groupW = xmax - xmin
    const groupH = ymax - ymin
    // 竖排投票过半，或整组外框明显呈竖长形（兼容竖排被拆成多个正方形单字的情况）
    const isVerticalGroup =
      verticalVotes >= Math.ceil(group.length / 2) ||
      (groupH > groupW * 1.15 && group.length >= 2)

    const sorted = [...group].sort((a, b) => {
      if (isVerticalGroup) {
        // 日漫竖排：从右到左分列，同列从上到下
        const avgColW = (a.w + b.w) * 0.35
        if (Math.abs(a.cx - b.cx) > avgColW) {
          return b.cx - a.cx
        }
        return a.cy - b.cy
      }
      // 横排：从上到下分行，同行从左到右
      const avgRowH = (a.h + b.h) * 0.35
      if (Math.abs(a.cy - b.cy) > avgRowH) {
        return a.cy - b.cy
      }
      return a.cx - b.cx
    })

    const rawCombined = sorted.map((b) => b.text).join(" ")
    const isCjkOrKana =
      HIRAGANA_KATAKANA_RE.test(rawCombined) ||
      CJK_RE.test(rawCombined) ||
      HANGUL_RE.test(rawCombined)
    // 重置全局正则 lastIndex
    HIRAGANA_KATAKANA_RE.lastIndex = 0
    CJK_RE.lastIndex = 0
    HANGUL_RE.lastIndex = 0

    const joined = isCjkOrKana
      ? sorted.map((b) => b.text).join("")
      : sorted.map((b) => b.text).join(" ")

    // 略微外扩边界，确保底衬遮盖原文字边缘
    const padX = Math.max(8, Math.min(22, groupW * 0.08))
    const padY = Math.max(8, Math.min(22, groupH * 0.08))
    const bx1 = Math.max(0, Math.round(xmin - padX))
    const by1 = Math.max(0, Math.round(ymin - padY))
    const bx2 = Math.min(1000, Math.round(xmax + padX))
    const by2 = Math.min(1000, Math.round(ymax + padY))
    const bw = bx2 - bx1
    const bh = by2 - by1
    const aspect = bh > 0 ? bw / bh : 1

    result.push({
      box_2d: [by1, bx1, by2, bx2],
      shape: aspect >= 0.45 && aspect <= 2.1 ? "ellipse" : "round_rect",
      original: joined,
    })
  }

  // 按漫画整页阅读顺序排序（由上到下、同高度从右到左）
  result.sort((a, b) => {
    const dy = a.box_2d[0] - b.box_2d[0]
    if (Math.abs(dy) > 90) return dy
    return b.box_2d[1] - a.box_2d[1]
  })

  return result
}

/**
 * 构建带重叠的网格 ROI（Vision 左下原点 0..1 归一化坐标）。
 */
function buildGridROIs(cols: number, rows: number, overlapRatio = 0.22): Vision.Rect[] {
  const stepX = 1 / cols
  const stepY = 1 / rows
  const padX = cols > 1 ? stepX * overlapRatio : 0
  const padY = rows > 1 ? stepY * overlapRatio : 0
  const rois: Vision.Rect[] = []
  for (let r = 0; r < rows; r++) {
    const y0 = Math.max(0, r * stepY - (r === 0 ? 0 : padY))
    const y1 = Math.min(1, (r + 1) * stepY + (r === rows - 1 ? 0 : padY))
    for (let c = 0; c < cols; c++) {
      const x0 = Math.max(0, c * stepX - (c === 0 ? 0 : padX))
      const x1 = Math.min(1, (c + 1) * stepX + (c === cols - 1 ? 0 : padX))
      rois.push({
        x: x0,
        y: y0,
        width: Math.max(0.05, x1 - x0),
        height: Math.max(0.05, y1 - y0),
      })
    }
  }
  return rois
}

/**
 * 构建物理像素裁剪块（左上原点像素坐标）：
 * 针对竖排日漫设计高密度重叠分格 + 竖向条带，确保每块子图内的竖排气泡占幅显著放大。
 */
function buildPhysicalCropRects(width: number, height: number): Array<{
  x: number
  y: number
  w: number
  h: number
}> {
  const aspect = height > 0 ? width / height : 1
  const cols = aspect < 0.45 ? 1 : aspect <= 1.05 ? 3 : 3
  const rows = aspect < 0.28 ? 7 : aspect < 0.45 ? 5 : aspect <= 1.05 ? 3 : 2
  const overlapX = cols > 1 ? 0.26 : 0
  const overlapY = rows > 1 ? 0.24 : 0

  const stepW = width / cols
  const stepH = height / rows
  const padW = stepW * overlapX
  const padH = stepH * overlapY

  const rects: Array<{ x: number; y: number; w: number; h: number }> = []
  for (let r = 0; r < rows; r++) {
    const y0 = Math.max(0, Math.floor(r * stepH - (r === 0 ? 0 : padH)))
    const y1 = Math.min(height, Math.ceil((r + 1) * stepH + (r === rows - 1 ? 0 : padH)))
    for (let c = 0; c < cols; c++) {
      const x0 = Math.max(0, Math.floor(c * stepW - (c === 0 ? 0 : padW)))
      const x1 = Math.min(width, Math.ceil((c + 1) * stepW + (c === cols - 1 ? 0 : padW)))
      const w = x1 - x0
      const h = y1 - y0
      if (w >= 32 && h >= 32) {
        rects.push({ x: x0, y: y0, w, h })
      }
    }
  }
  return rects
}

/**
 * 从已解码的 RGBA 像素缓冲中物理裁剪一块子图，并在四周加一圈纯白留白边（padPx），
 * 避免紧贴分格边界的竖排日文气泡被 Vision 检测器忽略。
 */
function cropRgbaWithWhiteMargin(
  src: Uint8Array,
  fullWidth: number,
  rect: { x: number; y: number; w: number; h: number },
  padPx: number
): UIImage | null {
  try {
    const dstW = rect.w + padPx * 2
    const dstH = rect.h + padPx * 2
    const dst = new Uint8Array(dstW * dstH * 4)
    dst.fill(255) // 四周纯白不透明留白

    const rowBytes = rect.w * 4
    for (let row = 0; row < rect.h; row++) {
      const srcStart = ((rect.y + row) * fullWidth + rect.x) * 4
      const dstStart = ((row + padPx) * dstW + padPx) * 4
      dst.set(src.subarray(srcStart, srcStart + rowBytes), dstStart)
    }
    return UIImage.fromRGBA(dstW, dstH, dst)
  } catch {
    return null
  }
}

function buildMediumROIs(width: number, height: number): Vision.Rect[] {
  const aspect = height > 0 ? width / height : 1
  if (aspect < 0.45) {
    return buildGridROIs(1, 4, 0.22)
  }
  return buildGridROIs(2, 2, 0.2)
}

/**
 * Vision.perform 限制单张输入图像不超过 16M 像素；超大图按比例安全缩放至 14M 像素内。
 */
function prepareImageForVision(uiImage: UIImage): UIImage {
  const pixels = uiImage.width * uiImage.height
  const maxSafePixels = 14_000_000
  if (pixels <= maxSafePixels || uiImage.width <= 0 || uiImage.height <= 0) {
    return uiImage
  }
  const scale = Math.sqrt(maxSafePixels / pixels)
  const targetW = Math.max(1, Math.floor(uiImage.width * scale))
  const targetH = Math.max(1, Math.floor(uiImage.height * scale))
  try {
    return uiImage.preparingThumbnail({ width: targetW, height: targetH }) ?? uiImage
  } catch {
    return uiImage
  }
}

interface VisionPixelWorkspace {
  width: number
  height: number
  rawRgba: Uint8Array
  enhancedRgba: Uint8Array
  enhancedImage: UIImage | null
  invertedImage: UIImage | null
}

/**
 * 一次像素解码同时构建：
 * 1) 原图高清晰度 RGBA（用于物理裁剪白边独立子图，彻底突破整图降采样对竖排日文的压制）；
 * 2) 锐化 + 高对比度白底黑字增强缓冲（专救细笔画明朝体竖排日文、淡彩字、网点字）；
 * 3) 反色高对比度缓冲（专救黑底白字、深色气泡白字、暗背景描边字）。
 */
function buildPixelWorkspace(uiImage: UIImage): VisionPixelWorkspace | null {
  try {
    if (
      typeof uiImage.toPixels !== "function" ||
      typeof UIImage.fromRGBA !== "function"
    ) {
      return null
    }

    // 保留长边最高 1800px，既保留清晰细笔画又避免大图 OOM
    const maxEdge = 1800
    let workImg = uiImage
    if (uiImage.width > maxEdge || uiImage.height > maxEdge) {
      const scale = maxEdge / Math.max(uiImage.width, uiImage.height)
      const w = Math.max(1, Math.round(uiImage.width * scale))
      const h = Math.max(1, Math.round(uiImage.height * scale))
      workImg = uiImage.preparingThumbnail({ width: w, height: h }) ?? uiImage
    }

    const px = workImg.toPixels({ format: "rgba8", alphaMode: "opaque" })
    const src = px.data
    const width = px.width
    const height = px.height
    const pixelCount = width * height
    const len = pixelCount * 4
    if (!src || src.length < len || width <= 0 || height <= 0) {
      return null
    }

    // 先算灰度亮度表，供 4-邻域轻度锐化使用（突出细瘦竖排日文笔画边缘）
    const lumBuf = new Uint8Array(pixelCount)
    for (let p = 0, i = 0; p < pixelCount; p++, i += 4) {
      lumBuf[p] = (src[i] * 77 + src[i + 1] * 150 + src[i + 2] * 29) >> 8
    }

    const enhancedBuf = new Uint8Array(len)
    const invertedBuf = new Uint8Array(len)

    for (let y = 0; y < height; y++) {
      const rowOffset = y * width
      const upOffset = y > 0 ? rowOffset - width : rowOffset
      const downOffset = y < height - 1 ? rowOffset + width : rowOffset
      for (let x = 0; x < width; x++) {
        const p = rowOffset + x
        const c = lumBuf[p]
        const left = x > 0 ? lumBuf[p - 1] : c
        const right = x < width - 1 ? lumBuf[p + 1] : c
        const up = lumBuf[upOffset + x]
        const down = lumBuf[downOffset + x]

        // 轻度拉普拉斯锐化：sharp = c * 1.8 - avgNeighbors * 0.8
        const avgN = (left + right + up + down) >> 2
        let sharp = c + (((c - avgN) * 3) >> 2)
        if (sharp < 0) sharp = 0
        else if (sharp > 255) sharp = 255

        // 高对比度拉伸 [42, 212] -> [0, 255]
        let e = ((sharp - 42) * 255) / 170
        if (e < 0) e = 0
        else if (e > 255) e = 255
        const eByte = e | 0

        const invLum = 255 - sharp
        let inv = ((invLum - 42) * 255) / 170
        if (inv < 0) inv = 0
        else if (inv > 255) inv = 255
        const invByte = inv | 0

        const i = p * 4
        enhancedBuf[i] = eByte
        enhancedBuf[i + 1] = eByte
        enhancedBuf[i + 2] = eByte
        enhancedBuf[i + 3] = 255

        invertedBuf[i] = invByte
        invertedBuf[i + 1] = invByte
        invertedBuf[i + 2] = invByte
        invertedBuf[i + 3] = 255
      }
    }

    return {
      width,
      height,
      rawRgba: src,
      enhancedRgba: enhancedBuf,
      enhancedImage: UIImage.fromRGBA(width, height, enhancedBuf),
      invertedImage: UIImage.fromRGBA(width, height, invertedBuf),
    }
  } catch {
    return null
  }
}

async function runVisionBatchSafe(
  image: UIImage,
  requests: Vision.ImageRequest<"text">[],
  passPriorityByIndex: (index: number) => number,
  minConfidence: number,
  isCancelled?: () => boolean
): Promise<RawTextBox[]> {
  const out: RawTextBox[] = []
  try {
    const results = await Vision.perform(image, requests)
    if (isCancelled?.()) {
      throw new Error("翻译已取消")
    }
    for (let i = 0; i < results.length; i++) {
      const res = results[i]
      if (res?.kind === "text" && Array.isArray(res.observations)) {
        out.push(...toRawTextBoxes(res.observations, passPriorityByIndex(i), minConfidence))
      }
    }
  } catch (err: any) {
    if (err?.message === "翻译已取消") throw err
  }
  return out
}

/**
 * 竖排日文极限强化多尺度 OCR 流水线：
 * 1) 全图主扫（纯 ["ja-JP"] 纠错/无纠错 + 自动语种 + 竖向 4 条带 ROI 专扫）；
 * 2) 物理像素裁剪独立高清子图（3×3 / 1×5~7 重叠分格 + 18px 纯白外框），每块同时在原图与锐化高对比度图上跑纯日语竖排识别，彻底解决 Vision 整图降采样与气泡黑框干扰导致的竖排漏字；
 * 3) 反色高对比度增强图（全图 + 4 块 ROI），专门召回黑底白字与深色描边字。
 */
async function recognizeImageTextMultiPass(
  uiImage: UIImage,
  isCancelled?: () => boolean
): Promise<RawTextBox[]> {
  const safeImage = prepareImageForVision(uiImage)
  const canPerformBatch =
    typeof Vision.perform === "function" &&
    typeof Vision.Request?.text === "function"

  const allBoxes: RawTextBox[] = []

  if (canPerformBatch) {
    const medROIs = buildMediumROIs(safeImage.width, safeImage.height)
    // 竖向 4 条带（4列×1行，带 32% 横向重叠）：专门迎合竖排日漫气泡纵长形态
    const verticalStrips = buildGridROIs(4, 1, 0.32)

    // 批次 A：原图全图多策略 + 4 根竖向条带纯日语专扫（共 8 个请求，0 置信度过滤）
    const batchA: Vision.ImageRequest<"text">[] = [
      Vision.Request.text({
        recognitionLevel: "accurate",
        recognitionLanguages: ["ja-JP"],
        usesLanguageCorrection: true,
        minimumTextHeight: 0,
      }),
      Vision.Request.text({
        recognitionLevel: "accurate",
        recognitionLanguages: ["ja-JP"],
        usesLanguageCorrection: false,
        minimumTextHeight: 0,
      }),
      Vision.Request.text({
        recognitionLevel: "accurate",
        usesLanguageCorrection: true,
        minimumTextHeight: 0,
      }),
      Vision.Request.text({
        recognitionLevel: "accurate",
        usesLanguageCorrection: false,
        minimumTextHeight: 0,
      }),
      ...verticalStrips.map((roi) =>
        Vision.Request.text({
          recognitionLevel: "accurate",
          recognitionLanguages: ["ja-JP"],
          usesLanguageCorrection: true,
          minimumTextHeight: 0,
          regionOfInterest: roi,
        })
      ),
    ]
    allBoxes.push(
      ...(await runVisionBatchSafe(safeImage, batchA, () => 1, 0, isCancelled))
    )

    // 批次 B：物理裁剪独立子图 + 18px 纯白留白 + 锐化增强图 + 反色图
    const workspace = buildPixelWorkspace(safeImage)
    if (isCancelled?.()) {
      throw new Error("翻译已取消")
    }

    if (workspace) {
      const cropRects = buildPhysicalCropRects(workspace.width, workspace.height)
      const padPx = 18
      const jaCropRequests: Vision.ImageRequest<"text">[] = [
        Vision.Request.text({
          recognitionLevel: "accurate",
          recognitionLanguages: ["ja-JP"],
          usesLanguageCorrection: true,
          minimumTextHeight: 0,
        }),
        Vision.Request.text({
          recognitionLevel: "accurate",
          recognitionLanguages: ["ja-JP"],
          usesLanguageCorrection: false,
          minimumTextHeight: 0,
        }),
      ]

      // 物理裁剪每块独立子图：逐块在原图与锐化高对比度图上跑纯日语竖排精扫
      for (const rect of cropRects) {
        if (isCancelled?.()) {
          throw new Error("翻译已取消")
        }
        const rawCropImg = cropRgbaWithWhiteMargin(workspace.rawRgba, workspace.width, rect, padPx)
        if (rawCropImg) {
          try {
            const cropResults = await Vision.perform(rawCropImg, jaCropRequests)
            if (isCancelled?.()) {
              throw new Error("翻译已取消")
            }
            for (const res of cropResults) {
              if (res?.kind === "text" && Array.isArray(res.observations)) {
                allBoxes.push(
                  ...mapCroppedCandidatesToFullImage(
                    res.observations,
                    rect,
                    padPx,
                    workspace.width,
                    workspace.height,
                    0,
                    0
                  )
                )
              }
            }
          } catch (err: any) {
            if (err?.message === "翻译已取消") throw err
          }
        }

        const enhCropImg = cropRgbaWithWhiteMargin(workspace.enhancedRgba, workspace.width, rect, padPx)
        if (enhCropImg) {
          try {
            const cropResults = await Vision.perform(enhCropImg, jaCropRequests)
            if (isCancelled?.()) {
              throw new Error("翻译已取消")
            }
            for (const res of cropResults) {
              if (res?.kind === "text" && Array.isArray(res.observations)) {
                allBoxes.push(
                  ...mapCroppedCandidatesToFullImage(
                    res.observations,
                    rect,
                    padPx,
                    workspace.width,
                    workspace.height,
                    2,
                    0.08
                  )
                )
              }
            }
          } catch (err: any) {
            if (err?.message === "翻译已取消") throw err
          }
        }
      }

      // 反色高对比度图：专门召回黑底白字 / 深色气泡白字 / 暗场景描边字
      if (workspace.invertedImage) {
        const invertedBatch: Vision.ImageRequest<"text">[] = [
          Vision.Request.text({
            recognitionLevel: "accurate",
            recognitionLanguages: ["ja-JP"],
            usesLanguageCorrection: true,
            minimumTextHeight: 0,
          }),
          Vision.Request.text({
            recognitionLevel: "accurate",
            recognitionLanguages: ["ja-JP"],
            usesLanguageCorrection: false,
            minimumTextHeight: 0,
          }),
          ...medROIs.slice(0, 4).map((roi) =>
            Vision.Request.text({
              recognitionLevel: "accurate",
              recognitionLanguages: ["ja-JP"],
              usesLanguageCorrection: false,
              minimumTextHeight: 0,
              regionOfInterest: roi,
            })
          ),
        ]
        allBoxes.push(
          ...(await runVisionBatchSafe(workspace.invertedImage, invertedBatch, () => 2, 0.1, isCancelled))
        )
      }
    } else {
      // 无法读取像素时，回退到原图 ROI 补漏
      const fallbackBatch: Vision.ImageRequest<"text">[] = medROIs.slice(0, 4).map((roi) =>
        Vision.Request.text({
          recognitionLevel: "accurate",
          recognitionLanguages: ["ja-JP"],
          usesLanguageCorrection: false,
          minimumTextHeight: 0,
          regionOfInterest: roi,
        })
      )
      allBoxes.push(
        ...(await runVisionBatchSafe(safeImage, fallbackBatch, () => 1, 0, isCancelled))
      )
    }

    if (allBoxes.length > 0) {
      return allBoxes
    }
  }

  // 回退路径：不支持 Vision.perform 时用 recognizeText 多通道
  const pass1 = await Vision.recognizeText(safeImage, {
    recognitionLevel: "accurate",
    recognitionLanguages: ["ja-JP"],
    usesLanguageCorrection: true,
    minimumTextHeight: 0,
  })
  if (isCancelled?.()) {
    throw new Error("翻译已取消")
  }
  allBoxes.push(...toRawTextBoxes(pass1.candidates || [], 1, 0))

  const pass2 = await Vision.recognizeText(safeImage, {
    recognitionLevel: "accurate",
    usesLanguageCorrection: false,
    minimumTextHeight: 0,
  })
  if (isCancelled?.()) {
    throw new Error("翻译已取消")
  }
  allBoxes.push(...toRawTextBoxes(pass2.candidates || [], 1, 0))

  return allBoxes
}

export interface ExtractedImageBubble {
  box_2d: [number, number, number, number]
  shape: "ellipse" | "round_rect"
  original: string
}

/**
 * 纯本地提取单张图片中的气泡坐标与原文（不调用翻译，供多页合并批量翻译复用）。
 */
export async function extractImageBubbles(
  filePath: string,
  options?: { isCancelled?: () => boolean }
): Promise<ExtractedImageBubble[]> {
  if (typeof Vision === "undefined" || typeof Vision.recognizeText !== "function") {
    throw new Error("当前环境不支持本地文字识别（Vision）")
  }
  const uiImage = UIImage.fromFile(filePath)
  if (!uiImage) {
    throw new Error("无法加载图片进行文字识别")
  }
  if (options?.isCancelled?.()) {
    throw new Error("翻译已取消")
  }

  const rawBoxes = await recognizeImageTextMultiPass(uiImage, options?.isCancelled)
  if (options?.isCancelled?.()) {
    throw new Error("翻译已取消")
  }

  return clusterRawBoxesToBubbles(rawBoxes)
}

/**
 * 纯本地识别并翻译单张漫画/插画的气泡：
 * Apple Vision 多区域 ROI 高召回识别 → 去重与气泡聚类 → Apple Translation 批量翻译
 */
export async function extractAndTranslateImageBubbles(
  filePath: string,
  options?: { source?: string; isCancelled?: () => boolean }
): Promise<OCRBubble[]> {
  const clustered = await extractImageBubbles(filePath, options)
  if (clustered.length === 0) {
    return []
  }

  const originals = clustered.map((item) => item.original)
  const translated = await translateTextsLocally(originals, {
    source: options?.source,
    isCancelled: options?.isCancelled,
  })

  return clustered.map((item, idx) => ({
    box_2d: item.box_2d,
    shape: item.shape,
    original: item.original,
    translation: translated[idx] || item.original,
  }))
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
