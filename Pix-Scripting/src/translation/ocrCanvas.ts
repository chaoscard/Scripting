export interface OCRBubble {
  /** [ymin, xmin, ymax, xmax]，左上原点归一化到 0~1000 */
  box_2d: [number, number, number, number]
  shape?: "ellipse" | "round_rect" | "rectangle" | "transparent"
  original?: string
  translation: string
}

function estimateCharWidth(ch: string, fontSize: number): number {
  return ch.charCodeAt(0) > 255 ? fontSize * 0.98 : fontSize * 0.55
}

function layoutTextLines(
  text: string,
  fontSize: number,
  maxTextWidth: number
): string[] {
  const lines: string[] = []
  let currentLine = ""
  let currentLineWidth = 0

  for (const char of text) {
    if (char === "\n") {
      if (currentLine) lines.push(currentLine)
      currentLine = ""
      currentLineWidth = 0
      continue
    }
    const charW = estimateCharWidth(char, fontSize)
    if (currentLineWidth + charW > maxTextWidth && currentLine.length > 0) {
      lines.push(currentLine)
      currentLine = char
      currentLineWidth = charW
    } else {
      currentLine += char
      currentLineWidth += charW
    }
  }
  if (currentLine) {
    lines.push(currentLine)
  }
  return lines
}

export function drawOCROverlay(
  ctx: any,
  size: { width: number; height: number },
  filePath: string,
  bubbles: OCRBubble[],
  showOverlay: boolean,
  hiddenIndices?: Set<number>,
  scale: number = 1.0
) {
  try {
    ctx.drawImage({ filePath }, 0, 0, size.width, size.height)
  } catch {}

  if (!showOverlay || !bubbles || bubbles.length === 0) {
    return
  }

  const effectiveScale = Math.max(0.5, Math.min(2.0, scale || 1.0))

  for (let idx = 0; idx < bubbles.length; idx++) {
    if (hiddenIndices && hiddenIndices.has(idx)) {
      continue
    }

    const bubble = bubbles[idx]
    const { box_2d, translation, shape: rawShape } = bubble
    if (!box_2d || box_2d.length !== 4 || !translation || !translation.trim()) continue

    const [ymin, xmin, ymax, xmax] = box_2d
    const rawX = (Math.max(0, Math.min(xmin, 1000)) / 1000) * size.width
    const rawY = (Math.max(0, Math.min(ymin, 1000)) / 1000) * size.height
    const rawW = ((Math.max(0, Math.min(xmax, 1000)) - Math.max(0, Math.min(xmin, 1000))) / 1000) * size.width
    const rawH = ((Math.max(0, Math.min(ymax, 1000)) - Math.max(0, Math.min(ymin, 1000))) / 1000) * size.height

    const centerX = rawX + rawW / 2
    const centerY = rawY + rawH / 2
    const minDrawDim = Math.max(16, size.width * 0.032)
    const scaledW = Math.max(minDrawDim, rawW * effectiveScale)
    const scaledH = Math.max(minDrawDim, rawH * effectiveScale)
    const scaledX = Math.max(0, Math.min(size.width - scaledW, centerX - scaledW / 2))
    const scaledY = Math.max(0, Math.min(size.height - scaledH, centerY - scaledH / 2))

    const shrinkX = scaledW * 0.015
    const shrinkY = scaledH * 0.015
    const x = scaledX + shrinkX
    const y = scaledY + shrinkY
    const w = Math.max(10, scaledW - shrinkX * 2)
    const h = Math.max(10, scaledH - shrinkY * 2)

    const aspect = w / h
    const effectiveShape =
      rawShape && rawShape !== "transparent"
        ? rawShape
        : aspect >= 0.45 && aspect <= 2.2
        ? "ellipse"
        : "round_rect"

    ctx.save()

    ctx.fillStyle = "rgba(255, 255, 255, 0.96)"
    ctx.strokeStyle = "rgba(0, 0, 0, 0.22)"
    ctx.lineWidth = Math.max(0.75, Math.min(w, h) * 0.024, size.width * 0.0018)

    if (effectiveShape === "ellipse") {
      const cx = x + w / 2
      const cy = y + h / 2
      const rx = w / 2
      const ry = h / 2
      ctx.beginPath()
      if (ctx.ellipse) {
        ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2)
      } else {
        const radius = Math.min(rx, ry)
        ctx.arc(cx, cy, radius, 0, Math.PI * 2)
      }
      ctx.closePath()
      ctx.fill()
      ctx.stroke()
    } else {
      const radius = Math.min(w / 2, h / 2, Math.min(w, h) * 0.32)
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
      ctx.fill()
      ctx.stroke()
    }

    ctx.clip()

    const insetRatio = effectiveShape === "ellipse" ? 0.26 : 0.1
    const maxTextWidth = Math.max(4, w * (1 - insetRatio))
    const maxTextHeight = Math.max(4, h * (1 - insetRatio))

    const cleanText = translation.trim()
    const charCount = Math.max(1, cleanText.length)
    const idealFontSize = Math.sqrt((maxTextWidth * maxTextHeight) / (charCount * 1.45))
    const upperLimit = Math.min(maxTextHeight * 0.7, maxTextWidth * 0.9)
    const lowerLimit = Math.max(2, maxTextHeight * 0.08)
    const initialFontSize = Math.min(upperLimit, Math.max(lowerLimit, idealFontSize)) * effectiveScale
    const minFont = Math.max(2, lowerLimit * 0.5)

    let fontSize = initialFontSize
    let lines: string[] = []
    let lineHeight = fontSize * 1.2

    for (let step = 0; step < 12; step++) {
      lines = layoutTextLines(cleanText, fontSize, maxTextWidth)
      lineHeight = fontSize * 1.2
      const totalTextHeight = lines.length * lineHeight
      if (totalTextHeight <= maxTextHeight || fontSize <= minFont) {
        break
      }
      fontSize = Math.max(minFont, fontSize * 0.92)
    }

    ctx.font = fontSize
    ctx.textAlign = "center"
    ctx.textBaseline = "middle"

    const totalTextHeight = lines.length * lineHeight
    const startY = y + (h - totalTextHeight) / 2 + lineHeight / 2
    const bubbleCenterX = x + w / 2

    ctx.fillStyle = "#111111"
    for (let i = 0; i < lines.length; i++) {
      const lineY = startY + i * lineHeight
      ctx.fillText(lines[i], bubbleCenterX, lineY, maxTextWidth)
    }

    ctx.restore()
  }
}
