// 小说阅读链路共用工具：供正文引擎（NovelReaderEngine）与 HTML 排版构建器（novelHtmlBuilder）使用。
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
  sidePadding: string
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

/** 解析当前生效的纸面纹理图标识键（供首帧与增量热更新去重，涵盖自定义图片与内置纸纹主题） */
export function resolvePaperBgKey(settings: NovelReaderSettings): string {
  if (settings.paperTheme === "custom_image") {
    return settings.customBgFileName
      ? `${settings.customBgFileName}|${settings.customBgVersion}`
      : ""
  }
  const spec = resolvePaperThemePalette(settings)
  return spec.builtinBgKey && spec.builtinBgDataUrl ? spec.builtinBgKey : ""
}

/**
 * 排版参数唯一真源：同时供横竖排首帧 HTML 与 window.applyTypography 热更新使用。
 *
 * includeCustomBgDataUrl 为 false 时省略 Base64 图串（用于滑块高频热更新，避免重复传大图）。
 */
export function buildTypographyPayload(
  settings: NovelReaderSettings,
  options?: { includeCustomBgDataUrl?: boolean; allowContentWidth?: boolean }
): NovelTypographyPayload {
  const fontFamily = resolveFontFamily(settings)
  const weights = resolveTypographyWeights(settings.fontWeight)
  const fontWeight = weights.base
  const lineHeight = settings.lineHeightRatio.toFixed(2)

  const letterSpacingH =
    settings.letterSpacing === "extra_tight"
      ? "-0.02em"
      : settings.letterSpacing === "tight"
      ? "0em"
      : settings.letterSpacing === "wide"
      ? "0.07em"
      : settings.letterSpacing === "extra_wide"
      ? "0.12em"
      : "0.03em"
  const letterSpacingV =
    settings.letterSpacing === "extra_tight"
      ? "0em"
      : settings.letterSpacing === "tight"
      ? "0.02em"
      : settings.letterSpacing === "wide"
      ? "0.11em"
      : settings.letterSpacing === "extra_wide"
      ? "0.17em"
      : "0.06em"

  const paragraphGapH =
    settings.paragraphSpacing === "tight"
      ? "0.35em"
      : settings.paragraphSpacing === "compact"
      ? "0.65em"
      : settings.paragraphSpacing === "loose"
      ? "1.65em"
      : settings.paragraphSpacing === "wide"
      ? "2.2em"
      : "1.15em"
  const paragraphGapV =
    settings.paragraphSpacing === "tight"
      ? "3px"
      : settings.paragraphSpacing === "compact"
      ? "6px"
      : settings.paragraphSpacing === "loose"
      ? "18px"
      : settings.paragraphSpacing === "wide"
      ? "26px"
      : "10px"

  const emptyLineH =
    settings.paragraphSpacing === "tight"
      ? "0.55em"
      : settings.paragraphSpacing === "compact"
      ? "0.75em"
      : settings.paragraphSpacing === "loose"
      ? "1.45em"
      : settings.paragraphSpacing === "wide"
      ? "1.85em"
      : "1.1em"
  const emptyLineV =
    settings.paragraphSpacing === "tight"
      ? "8px"
      : settings.paragraphSpacing === "compact"
      ? "10px"
      : settings.paragraphSpacing === "loose"
      ? "20px"
      : settings.paragraphSpacing === "wide"
      ? "28px"
      : "14px"

  const sidePadding =
    settings.pageMargin === "full"
      ? "8px"
      : settings.pageMargin === "narrow"
      ? "12px"
      : settings.pageMargin === "wide"
      ? "24px"
      : settings.pageMargin === "extra_wide"
      ? "32px"
      : "16px"

  // 大屏版心仅在 iPad 全屏模式生效（分栏模式本身不满宽，不跟随此参数），宽度按视口 70% 自适应
  const contentMaxWidth =
    options?.allowContentWidth && settings.contentWidth === "comfortable" ? "70%" : "none"

  const paperActive = isPaperThemeDisablingAmbient(settings)
  const paperSpec = paperActive ? resolvePaperThemePalette(settings) : null
  let paperVars: NovelPaperCssVars | null = null
  if (paperSpec) {
    paperVars = {
      bg: paperSpec.bg,
      text: paperSpec.text,
      secondary: paperSpec.secondary,
      divider: paperSpec.divider,
      accent: paperSpec.accent,
      cardBg: paperSpec.cardBg,
      cardBorder: paperSpec.cardBorder,
      glassShadow:
        paperSpec.colorScheme === "dark" ? WEB_GLASS_SHADOW.dark : WEB_GLASS_SHADOW.light,
    }
  }

  const isCustomImage = settings.paperTheme === "custom_image"
  const isBuiltinBg = Boolean(
    !isCustomImage && paperSpec?.builtinBgKey && paperSpec?.builtinBgDataUrl
  )
  const customBgKey = resolvePaperBgKey(settings)
  const includeDataUrl = options?.includeCustomBgDataUrl !== false
  const loadedDataUrl = includeDataUrl
    ? isCustomImage && settings.customBgFileName
      ? loadCustomBgDataUrl(settings.customBgFileName, settings.customBgVersion)
      : isBuiltinBg
      ? paperSpec!.builtinBgDataUrl
      : undefined
    : undefined
  const customBgActive = (isCustomImage && Boolean(settings.customBgFileName)) || isBuiltinBg

  const overlayAlpha = Math.max(0, Math.min(0.85, settings.customBgOverlayOpacity)).toFixed(2)
  const customBgOverlayCss = isBuiltinBg
    ? "transparent"
    : settings.customBgTone === "dark"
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
    sidePadding,
    contentMaxWidth,
    textAlign: settings.textAlign,
    indentMode: settings.paragraphIndent,
    emptyLineMode: settings.emptyLineMode,
    chapterStyle: settings.chapterStyle,
    paperActive,
    paperVars,
    customBgActive,
    customBgKey,
    customBgFit: isBuiltinBg ? "cover" : settings.customBgFit,
    customBgOverlayCss,
    customBgBlurPx: isBuiltinBg ? 0 : Math.max(0, Math.min(20, Math.round(settings.customBgBlur))),
  }
  if (includeDataUrl) {
    payload.customBgDataUrl = loadedDataUrl ?? null
  }
  return payload
}

/**
 * 正文排版字符统一归一化（仅作用于纯文本段，不触碰 HTML 标签、实体与 URL）：
 * - 清理隐藏格式字符（BOM / 零宽空格）与异常段内多空格
 * - 省略号（... / 。。。 / ・・・ / ⋯ / 孤立或过长 …）统一为标准双三点「……」
 * - 破折号（-- / ── / ―― / 过长 —）统一为标准双字破折号「——」
 * - 波浪号（〜 及 CJK 语境下的 ~）统一为标准全角「～」
 */
const CJK_CHAR_CLASS = "\\u3000-\\u303F\\u3040-\\u30FF\\u3400-\\u4DBF\\u4E00-\\u9FFF\\uF900-\\uFAFF\\uFF00-\\uFFEF"
const TILDE_BEFORE_CJK_RE = new RegExp(`([${CJK_CHAR_CLASS}])~+`, "g")
const TILDE_AFTER_CJK_RE = new RegExp(`~+([${CJK_CHAR_CLASS}])`, "g")

function normalizeTypographySegment(seg: string): string {
  if (!seg) return seg
  // 含协议头的裸链接文本不做标点改写
  if (/https?:\/\/|mailto:|pixiv:\/\//i.test(seg)) {
    return seg.replace(/[\uFEFF\u200B\r]/g, "")
  }
  let out = seg
    // 清理不可见干扰字符
    .replace(/[\uFEFF\u200B\r]/g, "")
    // 段内制表符与不间断/窄空格归一为普通空格，连续半角空格压缩为单空格
    .replace(/[\u00A0\u2002\u2003\t]+/g, " ")
    .replace(/ {2,}/g, " ")
    // 连续 2 个及以上全角空格压缩为单全角空格（避免破坏两端对齐）
    .replace(/\u3000{2,}/g, "\u3000")
    // 省略号统一为标准双三点「……」
    .replace(/\.{3,}|。{3,}|・{3,}|⋯+/g, "……")
    .replace(/…+/g, "……")
    // 破折号统一为标准双字破折号「——」（排除英文单词/数字内部单连字符）
    .replace(/(?:─{2,}|―{2,}|—{2,}|(?<![0-9A-Za-z])-{2,}(?![0-9A-Za-z]))/g, "——")
    // 波浪号统一为标准全角「～」
    .replace(/\u301C/g, "～")
    .replace(TILDE_BEFORE_CJK_RE, "$1～")
    .replace(TILDE_AFTER_CJK_RE, "～$1")
  return out
}

/** 仅对 HTML 标签和实体之外的纯文本段做排版字符统一（竖排同步补齐纵中横） */
function normalizeRenderedInlineHtml(html: string, isVertical: boolean): string {
  const parts = html.split(/(<[^>]+>|&[a-zA-Z0-9#]+;)/g)
  for (let i = 0; i < parts.length; i += 2) {
    const seg = parts[i]
    if (!seg) continue
    let normalized = normalizeTypographySegment(seg)
    if (isVertical) {
      normalized = normalized.replace(
        /(?<![0-9A-Za-z])([0-9]{2}|!\?|\?!|!!|\?\?)(?![0-9A-Za-z])/g,
        '<span class="tcy">$1</span>'
      )
    }
    parts[i] = normalized
  }
  return parts.join("")
}

const DIALOGUE_OPEN_RE = /^[\u300C\u300E\u201C\u2018\u300A\u3008\uFF08("']/
const PARAGRAPH_EDGE_WS_START_RE = /^[\u3000\t \u00A0\u2002\u2003\uFEFF\u200B]+/
const PARAGRAPH_EDGE_WS_END_RE = /[\u3000\t \u00A0\u2002\u2003\uFEFF\u200B]+$/

/**
 * 统一渲染正文段落块（横排与竖排共用）：
 * - 统一剥离段首/段尾手打空白，让首行缩进（不缩进 / 一字符 / 两字符 / 四字符）
 *   完全由阅读器引擎的 CSS 接管，零重载切换且对所有作品稳定生效；
 * - 对纯文本段做排版字符统一（省略号 / 破折号 / 波浪号 / 杂乱空白）；
 * - 标记连续空行的第 2 行及以后（empty-line-extra），让空行折叠切换零重载生效。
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
    if (p.replace(/[\s\u3000\uFEFF\u200B]/g, "").length === 0) {
      consecutiveEmpty += 1
      parts.push(
        consecutiveEmpty > 1
          ? '<div class="empty-line empty-line-extra"></div>'
          : '<div class="empty-line"></div>'
      )
      continue
    }

    consecutiveEmpty = 0
    const cleaned = p
      .replace(PARAGRAPH_EDGE_WS_START_RE, "")
      .replace(PARAGRAPH_EDGE_WS_END_RE, "")
    const isDialogue = DIALOGUE_OPEN_RE.test(cleaned)

    const rendered = normalizeRenderedInlineHtml(inlineRenderer(cleaned), isVertical)
    const attrs = isDialogue ? ' data-dialogue="1"' : ""
    parts.push(`<p class="paragraph"${attrs}>${rendered}</p>`)
  }

  return parts.join("\n")
}

/**
 * 小说 WebView 的「释放闸门」。
 *
 * 快速进出详情页时，旧实例的 stopLoading / dispose 与新实例的 loadHTML 会并发，
 * 两份 MB 级文档同时驻留渲染进程，系统回收进程后正文就是纯白。
 * 这里把所有释放登记到一条链上：新实例的首帧装载等它们全部结束后再开始；
 * 仅在紧接上一次卸载时等待短冷却窗口（180ms）让 WebKit 回收长文内存，首次进入 0 延迟。
 *
 * 只覆盖「换实例」（进出页面）；同一实例内换文档（横竖排 / 换章）不排队。
 */
const NOVEL_WEBVIEW_RELEASE_COOLDOWN_MS = 180
let novelWebViewRelease: Promise<void> = Promise.resolve()

/** 登记一次 WebView 释放（stopLoading + dispose），后续装载会等它结束 */
export function registerNovelWebViewRelease(
  release: () => Promise<void> | void
): void {
  novelWebViewRelease = novelWebViewRelease.then(release).catch(() => {})
}

/** 统一把旧 WebViewController 登记进释放闸门（停载 → 销毁 → 短冷却让 WebKit 回收长文文档） */
export function disposeNovelWebViewController(ctrl: any): void {
  if (!ctrl) return
  registerNovelWebViewRelease(async () => {
    try {
      await ctrl?.stopLoading?.()
    } catch {}
    try {
      ctrl?.dispose?.()
    } catch {}
    await new Promise<void>((resolve) =>
      setTimeout(resolve, NOVEL_WEBVIEW_RELEASE_COOLDOWN_MS)
    )
  })
}

/** 等所有已登记的释放结束后再执行（用于新实例的首帧装载） */
export function runAfterNovelWebViewRelease(task: () => void): void {
  void novelWebViewRelease.then(task).catch(() => {})
}
