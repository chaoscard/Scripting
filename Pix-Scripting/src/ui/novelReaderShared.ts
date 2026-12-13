// 小说阅读链路共用工具：详情页正文引擎（NovelReaderEngine）与沉浸阅读器（NovelImmersiveReader）共用。
// 2026-12-02 收敛：这四个函数原先在两个文件里各存一份，改一侧容易漏另一侧。
import {
  isPaperThemeDisablingAmbient,
  loadCustomBgDataUrl,
  resolveFontName,
  resolvePaperThemePalette,
  type NovelChapterStyle,
  type NovelCustomBgFit,
  type NovelEmptyLineMode,
  type NovelParagraphIndent,
  type NovelReaderSettings,
  type NovelTextAlign,
} from "../store/novelReaderSettings"
import { WEB_GLASS_SHADOW } from "./components/shadow"
import type { TextEmbeddedImage } from "../types"
import type { NovelChunkItem } from "./NovelReader"

/** 本地图片文件 → data URL（WebView 无法直读沙盒路径） */
export function getLocalImageDataUrl(filePath: string): string | null {
  try {
    if (!FileManager.existsSync(filePath)) return null
    const data = FileManager.readAsDataSync(filePath)
    if (!data) return null
    const lower = filePath.toLowerCase()
    const mime = lower.endsWith(".png")
      ? "image/png"
      : lower.endsWith(".webp")
      ? "image/webp"
      : "image/jpeg"
    return `data:${mime};base64,${data.toBase64String()}`
  } catch {
    return null
  }
}

/** pixiv 上传图对象 → 可用 URL */
export function getUploadedImageUrl(info?: TextEmbeddedImage): string | null {
  if (!info) return null
  return (
    info.urls?.["1200x1200"] ||
    info.urls?.original ||
    info.urls?.["480mw"] ||
    (info as any)?.urls?.large ||
    (info as any)?.urls?.medium ||
    (info as any)?.url ||
    null
  )
}

/** 正文图片块 → 可用 URL（先看块内 info，再按 imageId 反查 imagesMap） */
export function resolveUploadedImageUrl(
  chunk: NovelChunkItem,
  imagesMap?: Record<string, TextEmbeddedImage>
): string | null {
  const directUrl = getUploadedImageUrl(chunk.info)
  if (directUrl) return directUrl

  if (!chunk.imageId || !imagesMap) return null
  const id = chunk.imageId
  const imgObj =
    imagesMap[id] ||
    (imagesMap as any)[Number(id)] ||
    Object.values(imagesMap).find(
      (img: any) =>
        img?.novelImageId === id ||
        img?.id === id ||
        String(img?.novelImageId) === String(id) ||
        String(img?.id) === String(id)
    )

  return getUploadedImageUrl(imgObj)
}

/** 版式字体 → CSS font-family 串（系统默认或 Pro 选取的自定义系统字体） */
export function resolveFontFamily(settings: NovelReaderSettings): string {
  const fontName = resolveFontName(
    settings.fontId,
    settings.customFontPostscriptName
  )
  if (fontName) {
    return `"${fontName}", -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif`
  }
  return "-apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif"
}

const FONT_WEIGHT_CSS_MAP: Record<string, string> = {
  ultraLight: "100",
  thin: "200",
  light: "300",
  regular: "400",
  medium: "500",
  semibold: "600",
  bold: "700",
  heavy: "800",
  black: "900",
}

export function resolveFontWeightCss(weight: string): string {
  return FONT_WEIGHT_CSS_MAP[weight] || "400"
}

export interface NovelTypographyWeightScale {
  base: string
  strong: string
  chapterSoft: string
  chapterClassic: string
  chapterStrong: string
  headerTitle: string
}

/**
 * 相对正文字重的动态升阶表：保证任何正文字重档位下，
 * 原文加粗 [b:]、章节标题、标题内加粗与大标题均保持清晰层次、绝不平齐或倒挂。
 */
export function resolveTypographyWeights(weight: string): NovelTypographyWeightScale {
  const base = resolveFontWeightCss(weight)
  switch (base) {
    case "100":
    case "200":
      return {
        base,
        strong: "500",
        chapterSoft: "500",
        chapterClassic: "600",
        chapterStrong: "700",
        headerTitle: "600",
      }
    case "300":
      return {
        base,
        strong: "500",
        chapterSoft: "600",
        chapterClassic: "600",
        chapterStrong: "700",
        headerTitle: "700",
      }
    case "500":
      return {
        base,
        strong: "700",
        chapterSoft: "700",
        chapterClassic: "700",
        chapterStrong: "800",
        headerTitle: "800",
      }
    case "600":
      return {
        base,
        strong: "800",
        chapterSoft: "700",
        chapterClassic: "800",
        chapterStrong: "900",
        headerTitle: "800",
      }
    case "700":
    case "800":
    case "900":
      return {
        base,
        strong: "900",
        chapterSoft: "800",
        chapterClassic: "800",
        chapterStrong: "900",
        headerTitle: "900",
      }
    case "400":
    default:
      return {
        base: "400",
        strong: "600",
        chapterSoft: "600",
        chapterClassic: "700",
        chapterStrong: "800",
        headerTitle: "700",
      }
  }
}

export interface NovelPaperCssVars {
  bg: string
  text: string
  secondary: string
  divider: string
  accent: string
  cardBg: string
  cardBorder: string
  glassShadow: string
}

export interface NovelTypographyPayload {
  fontFamily: string
  fontSize: number
  fontWeight: string
  strongWeight: string
  chapterSoftWeight: string
  chapterClassicWeight: string
  chapterStrongWeight: string
  headerTitleWeight: string
  lineHeight: string
  letterSpacingH: string
  letterSpacingV: string
  paragraphGapH: string
  paragraphGapV: string
  emptyLineH: string
  emptyLineV: string
  sidePaddingMobile: string
  sidePaddingWide: string
  contentMaxWidth: string
  textAlign: NovelTextAlign
  indentMode: NovelParagraphIndent
  emptyLineMode: NovelEmptyLineMode
  chapterStyle: NovelChapterStyle
  paperActive: boolean
  paperVars: NovelPaperCssVars | null
  customBgActive: boolean
  customBgKey: string
  customBgDataUrl?: string | null
  customBgFit: NovelCustomBgFit
  customBgOverlayCss: string
  customBgBlurPx: number
}

/**
 * 排版参数唯一真源：同时供横竖排首帧 HTML 与 window.applyTypography 热更新使用。
 *
 * includeCustomBgDataUrl 为 false 时省略 Base64 图串（用于滑块高频热更新，避免重复传大图）。
 */
export function buildTypographyPayload(
  settings: NovelReaderSettings,
  options?: { includeCustomBgDataUrl?: boolean }
): NovelTypographyPayload {
  const fontFamily = resolveFontFamily(settings)
  const weights = resolveTypographyWeights(settings.fontWeight)
  const fontWeight = weights.base
  const lineHeight = settings.lineHeightRatio.toFixed(2)

  const letterSpacingH =
    settings.letterSpacing === "tight"
      ? "0em"
      : settings.letterSpacing === "wide"
      ? "0.07em"
      : "0.03em"
  const letterSpacingV =
    settings.letterSpacing === "tight"
      ? "0.02em"
      : settings.letterSpacing === "wide"
      ? "0.11em"
      : "0.06em"

  const paragraphGapH =
    settings.paragraphSpacing === "compact"
      ? "0.65em"
      : settings.paragraphSpacing === "loose"
      ? "1.65em"
      : "1.15em"
  const paragraphGapV =
    settings.paragraphSpacing === "compact"
      ? "6px"
      : settings.paragraphSpacing === "loose"
      ? "18px"
      : "10px"

  const emptyLineH =
    settings.paragraphSpacing === "compact"
      ? "0.75em"
      : settings.paragraphSpacing === "loose"
      ? "1.45em"
      : "1.1em"
  const emptyLineV =
    settings.paragraphSpacing === "compact"
      ? "10px"
      : settings.paragraphSpacing === "loose"
      ? "20px"
      : "14px"

  const sidePaddingMobile =
    settings.pageMargin === "narrow"
      ? "12px"
      : settings.pageMargin === "wide"
      ? "28px"
      : "18px"
  const sidePaddingWide =
    settings.pageMargin === "narrow"
      ? "18px"
      : settings.pageMargin === "wide"
      ? "44px"
      : "24px"

  const contentMaxWidth = settings.contentWidth === "comfortable" ? "760px" : "none"

  const paperActive = isPaperThemeDisablingAmbient(settings)
  let paperVars: NovelPaperCssVars | null = null
  if (paperActive) {
    const spec = resolvePaperThemePalette(settings)
    paperVars = {
      bg: spec.bg,
      text: spec.text,
      secondary: spec.secondary,
      divider: spec.divider,
      accent: spec.accent,
      cardBg: spec.cardBg,
      cardBorder: spec.cardBorder,
      glassShadow:
        spec.colorScheme === "dark" ? WEB_GLASS_SHADOW.dark : WEB_GLASS_SHADOW.light,
    }
  }

  const isCustomImage = settings.paperTheme === "custom_image"
  const customBgKey =
    isCustomImage && settings.customBgFileName
      ? `${settings.customBgFileName}|${settings.customBgVersion}`
      : ""
  const includeDataUrl = options?.includeCustomBgDataUrl !== false
  const loadedDataUrl =
    isCustomImage && settings.customBgFileName && includeDataUrl
      ? loadCustomBgDataUrl(settings.customBgFileName, settings.customBgVersion)
      : undefined
  const customBgActive = isCustomImage && Boolean(settings.customBgFileName)

  const overlayAlpha = Math.max(0, Math.min(0.85, settings.customBgOverlayOpacity)).toFixed(2)
  const customBgOverlayCss =
    settings.customBgTone === "dark"
      ? `rgba(14, 15, 18, ${overlayAlpha})`
      : `rgba(255, 252, 246, ${overlayAlpha})`

  const payload: NovelTypographyPayload = {
    fontFamily,
    fontSize: settings.fontSize,
    fontWeight,
    strongWeight: weights.strong,
    chapterSoftWeight: weights.chapterSoft,
    chapterClassicWeight: weights.chapterClassic,
    chapterStrongWeight: weights.chapterStrong,
    headerTitleWeight: weights.headerTitle,
    lineHeight,
    letterSpacingH,
    letterSpacingV,
    paragraphGapH,
    paragraphGapV,
    emptyLineH,
    emptyLineV,
    sidePaddingMobile,
    sidePaddingWide,
    contentMaxWidth,
    textAlign: settings.textAlign,
    indentMode: settings.paragraphIndent,
    emptyLineMode: settings.emptyLineMode,
    chapterStyle: settings.chapterStyle,
    paperActive,
    paperVars,
    customBgActive,
    customBgKey,
    customBgFit: settings.customBgFit,
    customBgOverlayCss,
    customBgBlurPx: Math.max(0, Math.min(20, Math.round(settings.customBgBlur))),
  }
  if (includeDataUrl) {
    payload.customBgDataUrl = loadedDataUrl ?? null
  }
  return payload
}

/** 竖排纵中横：仅对 HTML 标签之外的纯文本节点包裹 2 位阿拉伯数字与双标点（!? / !! / ??），不触碰标签属性与实体 */
function applyVerticalTcy(html: string): string {
  const parts = html.split(/(<[^>]+>|&[a-zA-Z0-9#]+;)/g)
  for (let i = 0; i < parts.length; i += 2) {
    const seg = parts[i]
    if (!seg) continue
    parts[i] = seg.replace(
      /(?<![0-9A-Za-z])([0-9]{2}|!\?|\?!|!!|\?\?)(?![0-9A-Za-z])/g,
      '<span class="tcy">$1</span>'
    )
  }
  return parts.join("")
}

const DIALOGUE_OPEN_RE = /^[\u300C\u300E\u201C\u2018\u300A\u3008\uFF08("']/
const LEADING_INDENT_RE = /^[\u3000\t ]/

/**
 * 统一渲染正文段落块（横排与竖排共用）：
 * - 标记已自带前导空白的段落（data-has-indent="1"）与对话开头段落（data-dialogue="1"），
 *   让首行缩进模式切换 100% 走 CSS 热更新，无需重载文档；
 * - 标记连续空行的第 2 行及以后（empty-line-extra），让空行折叠切换同样零重载生效。
 */
export function renderNovelParagraphsHtml(
  text: string,
  inlineRenderer: (src: string) => string,
  isVertical: boolean
): string {
  const paragraphs = (text || "").split("\n")
  const parts: string[] = []
  let consecutiveEmpty = 0

  for (const p of paragraphs) {
    if (p.replace(/[\s\u3000]/g, "").length === 0) {
      consecutiveEmpty += 1
      parts.push(
        consecutiveEmpty > 1
          ? '<div class="empty-line empty-line-extra"></div>'
          : '<div class="empty-line"></div>'
      )
      continue
    }

    consecutiveEmpty = 0
    const hasIndent = LEADING_INDENT_RE.test(p)
    const trimmed = p.replace(/^[\s\u3000]+/, "")
    const isDialogue = DIALOGUE_OPEN_RE.test(trimmed)

    let rendered = inlineRenderer(p)
    if (isVertical) {
      rendered = applyVerticalTcy(rendered)
    }

    const attrs =
      (hasIndent ? ' data-has-indent="1"' : "") +
      (isDialogue ? ' data-dialogue="1"' : "")
    parts.push(`<p class="paragraph"${attrs}>${rendered}</p>`)
  }

  return parts.join("\n")
}

/**
 * 小说 WebView 的「释放闸门」。
 *
 * 快速进出详情页时，旧实例的 stopLoading / dispose 与新实例的 loadHTML 会并发，
 * 两份 MB 级文档同时驻留渲染进程，系统回收进程后正文就是纯白。
 * 这里把所有释放登记到一条链上：新实例的首帧装载等它们全部结束后再开始。
 *
 * 只覆盖「换实例」（进出页面）；同一实例内换文档（横竖排 / 换章）不排队。
 */
let novelWebViewRelease: Promise<void> = Promise.resolve()

/** 登记一次 WebView 释放（stopLoading + dispose），后续装载会等它结束 */
export function registerNovelWebViewRelease(
  release: () => Promise<void> | void
): void {
  novelWebViewRelease = novelWebViewRelease.then(release).catch(() => {})
}

/** 等所有已登记的释放结束后再执行（用于新实例的首帧装载） */
export function runAfterNovelWebViewRelease(task: () => void): void {
  void novelWebViewRelease.then(task).catch(() => {})
}
