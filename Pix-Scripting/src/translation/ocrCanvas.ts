export interface OrientedRectNorm {
  /** 中心点（归一化 0~1，左上原点） */
  cx: number
  cy: number
  /** 宽高（归一化 0~1，相对于图宽/图高） */
  w: number
  h: number
  /** 顺时针旋转角（弧度），|angle| <= π/4；更陡峭（如竖排）归零水平 */
  angle: number
}

export interface OCRBubble {
  /** [ymin, xmin, ymax, xmax]，左上原点归一化到 0~1000 */
  box_2d: [number, number, number, number]
  shape?: "ellipse" | "round_rect" | "rectangle" | "transparent"
  /** 原文字组旋转外接框（归一化） */
  textRect?: OrientedRectNorm
  /** 原文字组中位行高（相对图高归一化） */
  lineHeightNorm?: number
  /** 背景采样结果：纯色融底或花背景白底板 */
  fillMode?: "background" | "plate"
  fillColor?: string
  textColor?: string
  original?: string
  translation: string
}

// 几何、采样与排版核心常量（全以原文字中位行高为相对单位）
const TEXT_MARGIN = 0.15
const PLATE_MARGIN = 0.3
const CORNER_RADIUS_RATIO = 0.35
const SHADOW_RADIUS_RATIO = 0.4
const REDUCED_SCALE = 0.85
const GROWN_SCALE = 1.25
const FLOOR_SHARE = 0.02
const SEARCH_STEPS = 12
const GROWTH_STEPS = 8
const LINE_HEIGHT_RATIO = 1.22

const RING_MARGINS = [0.15, 0.4]
const UNIFORM_SHARE = 0.85
const COLOR_TOLERANCE = 0.06
const MIN_SAMPLE_COUNT = 16
const MAX_BITMAP_EDGE = 512

interface PixelOrientedRect {
  cx: number
  cy: number
  w: number
  h: number
  angle: number
}

interface RGB {
  r: number
  g: number
  b: number
}

export interface PageSampleBitmap {
  pageW: number
  pageH: number
  bmpW: number
  bmpH: number
  bytesPerRow: number
  data: Uint8Array
}

function medianOf(values: number[]): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

function relativeLuminance(c: RGB): number {
  const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4))
  return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b)
}

function contrastRatio(a: RGB, b: RGB): number {
  const la = relativeLuminance(a)
  const lb = relativeLuminance(b)
  const lighter = Math.max(la, lb)
  const darker = Math.min(la, lb)
  return (lighter + 0.05) / (darker + 0.05)
}

function colorDist(a: RGB, b: RGB): number {
  return Math.max(Math.abs(a.r - b.r), Math.abs(a.g - b.g), Math.abs(a.b - b.b))
}

function rgbToCss(c: RGB): string {
  const r = Math.max(0, Math.min(255, Math.round(c.r * 255)))
  const g = Math.max(0, Math.min(255, Math.round(c.g * 255)))
  const b = Math.max(0, Math.min(255, Math.round(c.b * 255)))
  return `rgb(${r}, ${g}, ${b})`
}

function rectCornersPx(rect: PixelOrientedRect): Array<{ x: number; y: number }> {
  const hw = rect.w / 2
  const hh = rect.h / 2
  const cos = Math.cos(rect.angle)
  const sin = Math.sin(rect.angle)
  const local = [
    { x: -hw, y: -hh },
    { x: hw, y: -hh },
    { x: hw, y: hh },
    { x: -hw, y: hh },
  ]
  return local.map((p) => ({
    x: rect.cx + p.x * cos - p.y * sin,
    y: rect.cy + p.x * sin + p.y * cos,
  }))
}

function expandRect(rect: PixelOrientedRect, margin: number): PixelOrientedRect {
  return {
    cx: rect.cx,
    cy: rect.cy,
    w: Math.max(1, rect.w + margin * 2),
    h: Math.max(1, rect.h + margin * 2),
    angle: rect.angle,
  }
}

function scaleRect(rect: PixelOrientedRect, factor: number): PixelOrientedRect {
  return {
    cx: rect.cx,
    cy: rect.cy,
    w: Math.max(1, rect.w * factor),
    h: Math.max(1, rect.h * factor),
    angle: rect.angle,
  }
}

function polygonsIntersect(
  lhs: Array<{ x: number; y: number }>,
  rhs: Array<{ x: number; y: number }>
): boolean {
  if (lhs.length === 0 || rhs.length === 0) return false
  for (const poly of [lhs, rhs]) {
    for (let i = 0; i < poly.length; i++) {
      const p1 = poly[i]
      const p2 = poly[(i + 1) % poly.length]
      const ax = p2.y - p1.y
      const ay = p1.x - p2.x
      let minA = Infinity
      let maxA = -Infinity
      for (const p of lhs) {
        const proj = ax * p.x + ay * p.y
        if (proj < minA) minA = proj
        if (proj > maxA) maxA = proj
      }
      let minB = Infinity
      let maxB = -Infinity
      for (const p of rhs) {
        const proj = ax * p.x + ay * p.y
        if (proj < minB) minB = proj
        if (proj > maxB) maxB = proj
      }
      if (maxA < minB || maxB < minA) return false
    }
  }
  return true
}

/**
 * 将图片降采样为轻量 RGBA 位图，用于检测每个文本块周围是否为纯色底（气泡/白边/色块）。
 */
export function createPageSampleBitmap(image: UIImage): PageSampleBitmap | null {
  try {
    const pageW = image.width
    const pageH = image.height
    if (pageW <= 0 || pageH <= 0) return null
    const maxEdge = Math.max(pageW, pageH)
    const scale = maxEdge > MAX_BITMAP_EDGE ? MAX_BITMAP_EDGE / maxEdge : 1
    const targetW = Math.max(1, Math.round(pageW * scale))
    const targetH = Math.max(1, Math.round(pageH * scale))
    const sampledImg = scale < 1 && typeof image.renderedIn === "function"
      ? image.renderedIn({ width: targetW, height: targetH }) ?? image
      : image
    if (typeof sampledImg.toPixels !== "function") return null
    const pix = sampledImg.toPixels({
      format: "rgba8",
      colorSpace: "sRGB",
      dataType: "uint8Array",
    })
    if (!pix || !pix.data || pix.width <= 0 || pix.height <= 0) return null
    return {
      pageW,
      pageH,
      bmpW: pix.width,
      bmpH: pix.height,
      bytesPerRow: pix.bytesPerRow || pix.width * 4,
      data: pix.data,
    }
  } catch {
    return null
  }
}

function sampleColorAt(bmp: PageSampleBitmap, pageX: number, pageY: number): RGB | null {
  if (pageX < 0 || pageY < 0 || pageX >= bmp.pageW || pageY >= bmp.pageH) return null
  const bx = Math.min(bmp.bmpW - 1, Math.max(0, Math.floor((pageX / bmp.pageW) * bmp.bmpW)))
  const by = Math.min(bmp.bmpH - 1, Math.max(0, Math.floor((pageY / bmp.pageH) * bmp.bmpH)))
  const offset = by * bmp.bytesPerRow + bx * 4
  if (offset + 2 >= bmp.data.length) return null
  return {
    r: bmp.data[offset] / 255,
    g: bmp.data[offset + 1] / 255,
    b: bmp.data[offset + 2] / 255,
  }
}

function uniformColorOf(samples: RGB[]): RGB | null {
  if (samples.length < MIN_SAMPLE_COUNT) return null
  const r = medianOf(samples.map((s) => s.r))
  const g = medianOf(samples.map((s) => s.g))
  const b = medianOf(samples.map((s) => s.b))
  if (r == null || g == null || b == null) return null
  const med: RGB = { r, g, b }
  let matching = 0
  for (const s of samples) {
    if (colorDist(s, med) <= COLOR_TOLERANCE) matching++
  }
  return matching >= samples.length * UNIFORM_SHARE ? med : null
}

/**
 * 沿旋转底板外围两圈采样环（0.15x 与 0.40x 行高）检测背景颜色：
 * - 单色底（如气泡内部、纯色框、白边）：无痕融底 + WCAG 高对比度黑白字
 * - 复杂画面：纯白圆角底板 + 柔和阴影 + 黑字
 */
export function samplePlateFill(
  bmp: PageSampleBitmap | null,
  textRectNorm: OrientedRectNorm,
  lineHeightNorm: number
): { fillMode: "background" | "plate"; fillColor?: string; textColor: string } {
  if (!bmp) {
    return { fillMode: "plate", textColor: "#111111" }
  }
  const lineH = Math.max(4, lineHeightNorm * bmp.pageH)
  const textRectPx: PixelOrientedRect = {
    cx: textRectNorm.cx * bmp.pageW,
    cy: textRectNorm.cy * bmp.pageH,
    w: textRectNorm.w * bmp.pageW,
    h: textRectNorm.h * bmp.pageH,
    angle: textRectNorm.angle,
  }
  const platePx = expandRect(textRectPx, PLATE_MARGIN * lineH)
  const sx = bmp.bmpW / bmp.pageW
  const sy = bmp.bmpH / bmp.pageH
  const step = 2 / Math.max(sx, sy, 0.01)
  const WHITE: RGB = { r: 1, g: 1, b: 1 }
  const BLACK: RGB = { r: 0, g: 0, b: 0 }

  for (const margin of RING_MARGINS) {
    const ringRect = expandRect(platePx, margin * lineH)
    const corners = rectCornersPx(ringRect)
    const samples: RGB[] = []
    for (let i = 0; i < 4; i++) {
      const start = corners[i]
      const end = corners[(i + 1) % 4]
      const edgeLen = Math.hypot(end.x - start.x, end.y - start.y)
      const count = Math.max(1, Math.floor(edgeLen / step))
      for (let k = 0; k < count; k++) {
        const t = k / count
        const c = sampleColorAt(bmp, start.x + (end.x - start.x) * t, start.y + (end.y - start.y) * t)
        if (c) samples.push(c)
      }
    }
    const bg = uniformColorOf(samples)
    if (bg) {
      const isDark = contrastRatio(bg, WHITE) > contrastRatio(bg, BLACK)
      return {
        fillMode: "background",
        fillColor: rgbToCss(bg),
        textColor: isDark ? "#FFFFFF" : "#111111",
      }
    }
  }
  return { fillMode: "plate", textColor: "#111111" }
}

function isWideChar(code: number): boolean {
  return code > 255
}

function estimateCharWidth(ch: string, fontSize: number): number {
  const code = ch.charCodeAt(0)
  if (ch === " ") return fontSize * 0.3
  return isWideChar(code) ? fontSize * 0.98 : fontSize * 0.56
}

function wrapTextLines(
  text: string,
  fontSize: number,
  maxWidth: number,
  breaksWords: boolean
): string[] {
  const paragraphs = text.split(/\r?\n/)
  const lines: string[] = []
  const isCjkText = /[\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]/.test(text)

  for (const para of paragraphs) {
    const trimmed = para.trim()
    if (!trimmed) continue
    if (isCjkText || breaksWords) {
      let cur = ""
      let curW = 0
      for (const ch of trimmed) {
        const w = estimateCharWidth(ch, fontSize)
        if (curW + w > maxWidth && cur.length > 0) {
          lines.push(cur)
          cur = ch
          curW = w
        } else {
          cur += ch
          curW += w
        }
      }
      if (cur) lines.push(cur)
    } else {
      const words = trimmed.split(/\s+/)
      let cur = ""
      let curW = 0
      const spaceW = fontSize * 0.3
      for (const word of words) {
        let wordW = 0
        for (const ch of word) wordW += estimateCharWidth(ch, fontSize)
        if (cur.length === 0) {
          if (wordW > maxWidth) {
            return [] // 单词超宽，留给允许断词或缩小字号的步骤处理
          }
          cur = word
          curW = wordW
        } else if (curW + spaceW + wordW <= maxWidth) {
          cur += " " + word
          curW += spaceW + wordW
        } else {
          if (wordW > maxWidth) return []
          lines.push(cur)
          cur = word
          curW = wordW
        }
      }
      if (cur) lines.push(cur)
    }
  }
  return lines
}

/**
 * 在给定宽高的矩形内尝试排版文字；若放得下，再用二分收窄行宽使各行长度更均衡。
 */
function tryFitInBox(
  text: string,
  fontSize: number,
  boxW: number,
  boxH: number,
  breaksWords: boolean
): string[] | null {
  if (boxW <= 2 || boxH <= 2 || fontSize <= 1) return null
  const lineHeight = fontSize * LINE_HEIGHT_RATIO
  const initialLines = wrapTextLines(text, fontSize, boxW, breaksWords)
  if (initialLines.length === 0) return null
  if (initialLines.length * lineHeight > boxH) return null

  // 超过 1 行时收窄行宽以均衡每行字数，避免最后一行孤字
  const targetCount = initialLines.length
  if (targetCount <= 1) return initialLines

  let lo = boxW * 0.35
  let hi = boxW
  let best = initialLines
  for (let step = 0; step < 6; step++) {
    const mid = (lo + hi) / 2
    const candidate = wrapTextLines(text, fontSize, mid, breaksWords)
    if (candidate.length > 0 && candidate.length <= targetCount) {
      best = candidate
      hi = mid
    } else {
      lo = mid
    }
  }
  return best
}

interface ResolvedBubbleLayout {
  index: number
  bubble: OCRBubble
  plate: PixelOrientedRect
  textArea: PixelOrientedRect
  cornerRadius: number
  shadowRadius: number
  fontSize: number
  lines: string[]
  lineHeight: number
}

function resolveBubbleRectPx(
  bubble: OCRBubble,
  size: { width: number; height: number }
): { textRect: PixelOrientedRect; lineHeight: number } {
  if (bubble.textRect && bubble.textRect.w > 0 && bubble.textRect.h > 0) {
    const textRect: PixelOrientedRect = {
      cx: bubble.textRect.cx * size.width,
      cy: bubble.textRect.cy * size.height,
      w: bubble.textRect.w * size.width,
      h: bubble.textRect.h * size.height,
      angle: bubble.textRect.angle,
    }
    const lineHeight = Math.max(
      6,
      (bubble.lineHeightNorm && bubble.lineHeightNorm > 0
        ? bubble.lineHeightNorm * size.height
        : Math.min(textRect.h, textRect.w))
    )
    return { textRect, lineHeight }
  }
  const [ymin, xmin, ymax, xmax] = bubble.box_2d
  const x1 = (Math.max(0, Math.min(xmin, 1000)) / 1000) * size.width
  const y1 = (Math.max(0, Math.min(ymin, 1000)) / 1000) * size.height
  const x2 = (Math.max(0, Math.min(xmax, 1000)) / 1000) * size.width
  const y2 = (Math.max(0, Math.min(ymax, 1000)) / 1000) * size.height
  const w = Math.max(10, x2 - x1)
  const h = Math.max(10, y2 - y1)
  return {
    textRect: { cx: x1 + w / 2, cy: y1 + h / 2, w, h, angle: 0 },
    lineHeight: Math.max(6, Math.min(h * 0.45, size.height * 0.025)),
  }
}

function computePlateGrowth(
  baseArea: PixelOrientedRect,
  otherAreas: PixelOrientedRect[]
): number {
  const basePoly = rectCornersPx(baseArea)
  const otherPolys = otherAreas.map(rectCornersPx).filter((poly) => !polygonsIntersect(basePoly, poly))
  if (otherPolys.length === 0) return GROWN_SCALE

  const isClear = (factor: number): boolean => {
    const grownPoly = rectCornersPx(scaleRect(baseArea, factor))
    for (const other of otherPolys) {
      if (polygonsIntersect(grownPoly, other)) return false
    }
    return true
  }

  if (isClear(GROWN_SCALE)) return GROWN_SCALE
  let lo = 1.0
  let hi = GROWN_SCALE
  for (let i = 0; i < GROWTH_STEPS; i++) {
    const mid = (lo + hi) / 2
    if (isClear(mid)) lo = mid
    else hi = mid
  }
  return lo
}

function clampRectInsidePage(
  rect: PixelOrientedRect,
  size: { width: number; height: number }
): PixelOrientedRect {
  const halfW = rect.w / 2
  const halfH = rect.h / 2
  const cx = Math.max(halfW, Math.min(size.width - halfW, rect.cx))
  const cy = Math.max(halfH, Math.min(size.height - halfH, rect.cy))
  return { ...rect, cx: Number.isFinite(cx) ? cx : rect.cx, cy: Number.isFinite(cy) ? cy : rect.cy }
}

/**
 * 全页统一字号二分拟合 + 避让邻框的底板排版。
 * 始终基于整页全部气泡计算布局，单气泡隐藏仅影响最终绘制跳过，避免点击一个气泡引起其他气泡字号/底板跳动。
 */
function layoutPageBubbles(
  bubbles: OCRBubble[],
  size: { width: number; height: number },
  userScale: number
): ResolvedBubbleLayout[] {
  interface Prep {
    index: number
    bubble: OCRBubble
    text: string
    textRect: PixelOrientedRect
    lineHeight: number
    baseTextArea: PixelOrientedRect
    grownScale: number
    grownTextArea: PixelOrientedRect
  }

  const allItems: Array<{ index: number; bubble: OCRBubble; text: string; textRect: PixelOrientedRect; lineHeight: number }> = []
  for (let i = 0; i < bubbles.length; i++) {
    const b = bubbles[i]
    const text = (b.translation || "").trim()
    if (!text) continue
    const { textRect, lineHeight } = resolveBubbleRectPx(b, size)
    allItems.push({ index: i, bubble: b, text, textRect, lineHeight })
  }
  if (allItems.length === 0) return []

  const baseAreas = allItems.map((v) => expandRect(v.textRect, TEXT_MARGIN * v.lineHeight))
  const preps: Prep[] = allItems.map((v, idx) => {
    const others = baseAreas.filter((_, j) => j !== idx)
    const growth = computePlateGrowth(baseAreas[idx], others)
    return {
      ...v,
      baseTextArea: baseAreas[idx],
      grownScale: growth,
      grownTextArea: scaleRect(baseAreas[idx], growth),
    }
  })

  const tryPlace = (
    p: Prep,
    fontSize: number
  ): { fontSize: number; lines: string[]; isGrown: boolean } | null => {
    const reduced = fontSize * REDUCED_SCALE
    // 步骤 1：页字号放入原文字区
    let lines = tryFitInBox(p.text, fontSize, p.baseTextArea.w, p.baseTextArea.h, false)
    if (lines) return { fontSize, lines, isGrown: false }
    // 步骤 2：85% 字号放入原文字区
    lines = tryFitInBox(p.text, reduced, p.baseTextArea.w, p.baseTextArea.h, false)
    if (lines) return { fontSize: reduced, lines, isGrown: false }
    // 步骤 3：85% 字号允许字符级换行放入原文字区
    lines = tryFitInBox(p.text, reduced, p.baseTextArea.w, p.baseTextArea.h, true)
    if (lines) return { fontSize: reduced, lines, isGrown: false }
    // 步骤 4：85% 字号放入最多膨胀至 1.25x（避让邻居）的底板
    lines = tryFitInBox(p.text, reduced, p.grownTextArea.w, p.grownTextArea.h, true)
    if (lines) return { fontSize: reduced, lines, isGrown: true }
    return null
  }

  const ceilingBase = medianOf(preps.map((p) => p.lineHeight / LINE_HEIGHT_RATIO)) ?? (size.width * 0.03)
  const ceiling = Math.max(4, ceilingBase * userScale)
  const floor = Math.min(ceiling, Math.max(4, size.width * FLOOR_SHARE * userScale))

  const constraining = preps.filter((p) => tryPlace(p, floor) !== null)
  const fitsAll = (fs: number): boolean => constraining.every((p) => tryPlace(p, fs) !== null)

  let pageFontSize = ceiling
  if (!fitsAll(ceiling)) {
    let lo = floor
    let hi = ceiling
    for (let s = 0; s < SEARCH_STEPS; s++) {
      const mid = (lo + hi) / 2
      if (fitsAll(mid)) lo = mid
      else hi = mid
    }
    pageFontSize = lo
  }

  return preps.map((p) => {
    const placed = tryPlace(p, pageFontSize)
    let fontSize: number
    let lines: string[]
    let isGrown: boolean

    if (placed) {
      fontSize = placed.fontSize
      lines = placed.lines
      isGrown = placed.isGrown
    } else {
      // 极端长句兜底：在膨胀底板内继续微缩字号保证完整可读
      isGrown = true
      fontSize = pageFontSize * REDUCED_SCALE
      lines = wrapTextLines(p.text, fontSize, p.grownTextArea.w, true)
      for (let k = 0; k < 10 && lines.length * fontSize * LINE_HEIGHT_RATIO > p.grownTextArea.h && fontSize > 4; k++) {
        fontSize = Math.max(4, fontSize * 0.9)
        lines = wrapTextLines(p.text, fontSize, p.grownTextArea.w, true)
      }
      if (lines.length === 0) lines = [p.text]
    }

    const activeTextArea = clampRectInsidePage(
      isGrown ? p.grownTextArea : p.baseTextArea,
      size
    )
    const plateExtra = (PLATE_MARGIN - TEXT_MARGIN) * p.lineHeight
    const plate = clampRectInsidePage(
      expandRect(activeTextArea, plateExtra),
      size
    )

    return {
      index: p.index,
      bubble: p.bubble,
      plate,
      textArea: activeTextArea,
      cornerRadius: Math.min(plate.w / 2, plate.h / 2, CORNER_RADIUS_RATIO * p.lineHeight),
      shadowRadius: SHADOW_RADIUS_RATIO * p.lineHeight,
      fontSize,
      lines,
      lineHeight: fontSize * LINE_HEIGHT_RATIO,
    }
  })
}

function traceRoundedRect(
  ctx: any,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2))
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.lineTo(x + w - radius, y)
  ctx.arcTo(x + w, y, x + w, y + radius, radius)
  ctx.lineTo(x + w, y + h - radius)
  ctx.arcTo(x + w, y + h, x + w - radius, y + h, radius)
  ctx.lineTo(x + radius, y + h)
  ctx.arcTo(x, y + h, x, y + h - radius, radius)
  ctx.lineTo(x, y + radius)
  ctx.arcTo(x, y, x + radius, y, radius)
  ctx.closePath()
}

export function drawOCROverlay(
  ctx: any,
  size: { width: number; height: number },
  filePath: string,
  bubbles: OCRBubble[],
  showOverlay: boolean,
  hiddenIndices?: Set<number>,
  scale: number = 1.0,
  drawBackground: boolean = true
) {
  if (drawBackground) {
    try {
      ctx.drawImage({ filePath }, 0, 0, size.width, size.height)
    } catch {}
  }

  if (!showOverlay || !bubbles || bubbles.length === 0) {
    return
  }

  const effectiveScale = Math.max(0.6, Math.min(1.6, scale || 1.0))
  const allLayouts = layoutPageBubbles(bubbles, size, effectiveScale)
  const layouts = hiddenIndices && hiddenIndices.size > 0
    ? allLayouts.filter((item) => !hiddenIndices.has(item.index))
    : allLayouts
  if (layouts.length === 0) return

  // Pass 1：先绘制全部底板，确保任意气泡底板都不会遮挡相邻气泡的文字
  for (const item of layouts) {
    const { plate, cornerRadius, shadowRadius, bubble } = item
    const hw = plate.w / 2
    const hh = plate.h / 2
    ctx.save()
    ctx.translate(plate.cx, plate.cy)
    if (plate.angle !== 0) {
      ctx.rotate(plate.angle)
    }

    if (bubble.fillMode === "background" && bubble.fillColor) {
      ctx.fillStyle = bubble.fillColor
      traceRoundedRect(ctx, -hw, -hh, plate.w, plate.h, cornerRadius)
      ctx.fill()
    } else {
      // 复杂画面背景：纯白圆角底板 + 柔和外投影
      if (typeof ctx.shadowColor !== "undefined") {
        ctx.shadowColor = "rgba(0, 0, 0, 0.3)"
        ctx.shadowBlur = shadowRadius
        ctx.shadowOffsetX = 0
        ctx.shadowOffsetY = Math.max(0.5, shadowRadius * 0.15)
      }
      ctx.fillStyle = "#FFFFFF"
      traceRoundedRect(ctx, -hw, -hh, plate.w, plate.h, cornerRadius)
      ctx.fill()
    }

    ctx.restore()
  }

  // Pass 2：再绘制全部译文
  for (const item of layouts) {
    const { textArea, fontSize, lines, lineHeight, bubble } = item
    ctx.save()
    ctx.translate(textArea.cx, textArea.cy)
    if (textArea.angle !== 0) {
      ctx.rotate(textArea.angle)
    }

    ctx.font = fontSize
    ctx.textAlign = "center"
    ctx.textBaseline = "middle"
    ctx.fillStyle = bubble.textColor || "#111111"

    const totalH = lines.length * lineHeight
    const startY = -totalH / 2 + lineHeight / 2
    for (let i = 0; i < lines.length; i++) {
      ctx.fillText(lines[i], 0, startY + i * lineHeight, textArea.w)
    }

    ctx.restore()
  }
}
