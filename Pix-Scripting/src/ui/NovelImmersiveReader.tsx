import {
  Button,
  type Color,
  Device,
  HStack,
  Image,
  Menu,
  NavigationStack,
  ProgressView,
  Rectangle,
  Spacer,
  Text,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type VirtualNode,
  VStack,
  WebView,
  ZStack,
} from "scripting"
import { appGlass, appInteractiveGlass, appCustomTint, appCustomTintHex } from "./components/glass"
import { WEB_GLASS_SHADOW, shadowFloat } from "./components/shadow"
import { PrivacyShield } from "./components/PrivacyShield"
import { DynamicIslandBrandCapsule } from "./components/DynamicIslandBrandCapsule"
import { useLayoutMetrics, useEffectiveIsDark } from "./Hooks"
import { presentExternalURL, routeForDescriptionLink } from "./components"
import { requestPixivRoute } from "../store/routeNavigation"
import {
  isPaperThemeDisablingAmbient,
  loadNovelReaderSettings,
  onNovelReaderSettingsChanged,
  resolvePaperBackdropHex,
  resolvePaperThemeColorScheme,
  type NovelReaderSettings,
} from "../store/novelReaderSettings"
import { getNovelProgress, recordNovelProgress } from "../store/novelProgress"
import { NovelTypographySheet } from "./NovelTypographySheet"
import type { PixivNovel, PixivNovelDetail, TextEmbeddedImage } from "../types"
import {
  escapeHtml,
  formatPixivRubyText,
  formatPixivRubyToHtml,
  getNovelChapters,
  groupChunksByPage,
  parseNovelToChunks,
  type NovelChunkItem,
} from "./NovelReader"
import { imageUrlOf, loadImage, novelThumbUrlOf } from "../image/imageLoader"
import { useNovelExperimentalAmbientPalette, generateAmbientBackgroundCss } from "./ambient"
import { session } from "../api/session"
import { illustrationDetail, novelDetail, novelViewerData } from "../api/pixiv"
import { getCachedNovel, cacheNovel } from "../store/novelCache"
import { recordNovelHistory } from "../store/history"
import { useSeriesEpisodeNav, type SeriesEpisodeNavState } from "./SeriesEpisodePager"
import { triggerHaptic } from "../platform/haptics"
import {
  buildTypographyPayload,
  getLocalImageDataUrl,
  registerNovelWebViewRelease,
  renderNovelParagraphsHtml,
  resolveUploadedImageUrl,
  runAfterNovelWebViewRelease,
  type NovelTypographyPayload,
} from "./novelReaderShared"

function isVirtualNode(v: unknown): v is VirtualNode {
  return !!v && typeof v === "object" && ("render" in v || "isInternal" in v || "props" in v)
}

function extractNovelCoverUrl(novel: PixivNovelDetail | PixivNovel | null | undefined): string | null {
  if (!novel) return null
  return (
    novel.image_urls?.large ||
    novel.image_urls?.medium ||
    (novel as any)?.series?.cover_image_urls?.medium ||
    novelThumbUrlOf(novel as any) ||
    null
  )
}

export interface NovelImmersiveReaderViewProps {
  novelId: number
  title: string
  text: string
  coverUrl?: string | null
  textEmbeddedImages?: Record<string, TextEmbeddedImage>
  markerPage?: number | null
  currentPage?: number
  initialChunkId?: string | null
  seriesID?: number | null
  seriesTitle?: string | null
  seriesPrev?: { id: number; title?: string } | null
  seriesNext?: { id: number; title?: string } | null
  episodeNumber?: number | null
  onClose: (lastChunkId: string | null, page: number, finalNovelId: number) => void
  onToggleMarker?: () => Promise<void> | void
  onJumpToPage?: (page: number) => void
  onNavigateNovel?: (novelId: number) => void
  onNavigateSeries?: (seriesId: number) => void
}

/** 系统符号 → PNG data URL 缓存；键里带色调，避免自定义色调切换后拿到旧图 */
const symbolDataUrlCache = new Map<string, string>()

function getSymbolDataUrl(name: string, tint: string): string {
  const key = `${name}|${tint}`
  const cached = symbolDataUrlCache.get(key)
  if (cached !== undefined) return cached
  const url = getSystemSymbolDataUrl(name, tint as Color) || ""
  symbolDataUrlCache.set(key, url)
  return url
}

function getSystemSymbolDataUrl(name: string, tintColor: Color = "systemBlue"): string | null {
  try {
    if (typeof UIImage !== "undefined" && typeof UIImage.fromSFSymbol === "function") {
      const img = UIImage.fromSFSymbol(name)
      const tinted = img?.withTintColor(tintColor)
      const b64 = tinted?.toPNGBase64String() || img?.toPNGBase64String()
      if (b64) return `data:image/png;base64,${b64}`
    }
  } catch {}
  return null
}

function getBooksSymbolDataUrl(tint: string): string {
  return getSymbolDataUrl("books.vertical", tint)
}

function getLeftSymbolDataUrl(tint: string): string {
  return getSymbolDataUrl("chevron.left", tint)
}

function getRightSymbolDataUrl(tint: string): string {
  return getSymbolDataUrl("chevron.right", tint)
}

function getUpSymbolDataUrl(tint: string): string {
  return getSymbolDataUrl("chevron.up", tint)
}

function getDownSymbolDataUrl(tint: string): string {
  return getSymbolDataUrl("chevron.down", tint)
}

/** 横排内容区的上下内边距：两者都没传时不输出 style 属性 */
function contentPaddingStyle(top?: number, bottom?: number): string {
  const rules: string[] = []
  if (typeof top === "number") rules.push(`padding-top:${Math.round(top)}px;`)
  if (typeof bottom === "number") rules.push(`padding-bottom:${Math.round(bottom)}px;`)
  return rules.length > 0 ? ` style="${rules.join("")}"` : ""
}

/** 竖排容器的上下内边距：调用方传值优先，未传时沿用沉浸浮球时代的默认值 */
function verticalPaddingPx(inset: number | undefined, fallback: number): string {
  return `${Math.round(typeof inset === "number" ? inset : fallback)}px`
}

const THEME_CSS_VARS = `
  :root {
    color-scheme: light dark;
    --bg-color: #FAFAFA;
    --text-color: #1C1C1E;
    --secondary-text-color: #8E8E93;
    --divider-color: rgba(128, 128, 128, 0.18);
    --accent-color: #007AFF;
    --card-bg: rgba(255, 255, 255, 0.72);
    --card-border: rgba(0, 0, 0, 0.04);
    --glass-shadow: ${WEB_GLASS_SHADOW.light};
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg-color: #000000;
      --text-color: #F2F2F7;
      --secondary-text-color: #98989D;
      --divider-color: rgba(255, 255, 255, 0.15);
      --accent-color: #0A84FF;
      --card-bg: rgba(36, 36, 38, 0.72);
      --card-border: rgba(255, 255, 255, 0.12);
      --glass-shadow: ${WEB_GLASS_SHADOW.dark};
    }
  }
`

function buildInitialPaperOverrideCss(tp: NovelTypographyPayload): string {
  const layoutVars = `
  :root {
    --novel-letter-spacing-h: ${tp.letterSpacingH};
    --novel-letter-spacing-v: ${tp.letterSpacingV};
    --novel-paragraph-gap-h: ${tp.paragraphGapH};
    --novel-paragraph-gap-v: ${tp.paragraphGapV};
    --novel-empty-line-h: ${tp.emptyLineH};
    --novel-empty-line-v: ${tp.emptyLineV};
    --novel-side-padding-mobile: ${tp.sidePaddingMobile};
    --novel-side-padding-wide: ${tp.sidePaddingWide};
    --novel-content-max-width: ${tp.contentMaxWidth};
    --novel-text-align: ${tp.textAlign};
    --novel-strong-weight: ${tp.strongWeight};
    --novel-chapter-soft-weight: ${tp.chapterSoftWeight};
    --novel-chapter-classic-weight: ${tp.chapterClassicWeight};
    --novel-chapter-strong-weight: ${tp.chapterStrongWeight};
    --novel-header-title-weight: ${tp.headerTitleWeight};
  }`
  if (!tp.paperActive || !tp.paperVars) return layoutVars
  const v = tp.paperVars
  return `${layoutVars}
  :root {
    --bg-color: ${v.bg};
    --text-color: ${v.text};
    --secondary-text-color: ${v.secondary};
    --divider-color: ${v.divider};
    --accent-color: ${v.accent};
    --card-bg: ${v.cardBg};
    --card-border: ${v.cardBorder};
    --glass-shadow: ${v.glassShadow};
  }`
}

function buildPaperBgLayerCss(tp: NovelTypographyPayload): string {
  const hasImage = tp.customBgActive && Boolean(tp.customBgDataUrl)
  const bgImg = hasImage ? `url("${tp.customBgDataUrl}")` : "none"
  const bgSize = tp.customBgFit === "repeat" ? "auto" : "cover"
  const bgRepeat = tp.customBgFit === "repeat" ? "repeat" : "no-repeat"
  const blurFilter = tp.customBgBlurPx > 0 ? `blur(${tp.customBgBlurPx}px)` : "none"
  return `
  .paper-bg-layer {
    position: fixed;
    top: -24px;
    left: -24px;
    right: -24px;
    bottom: -24px;
    z-index: -9998;
    pointer-events: none;
    background-image: ${bgImg};
    background-size: ${bgSize};
    background-repeat: ${bgRepeat};
    background-position: center center;
    filter: ${blurFilter};
    -webkit-filter: ${blurFilter};
    opacity: ${hasImage ? 1 : 0};
    transition: opacity 0.25s ease;
  }
  .paper-bg-overlay {
    position: fixed;
    top: 0;
    left: 0;
    width: 100vw;
    height: 100vh;
    z-index: -9997;
    pointer-events: none;
    background: ${hasImage ? tp.customBgOverlayCss : "transparent"};
    opacity: ${hasImage ? 1 : 0};
    transition: background 0.2s ease, opacity 0.25s ease;
  }`
}

function buildBodyDataAttrs(tp: NovelTypographyPayload): string {
  return (
    ` data-indent="${tp.indentMode}"` +
    ` data-empty-lines="${tp.emptyLineMode}"` +
    ` data-chapter-style="${tp.chapterStyle}"` +
    ` data-paper-active="${tp.paperActive ? "1" : "0"}"`
  )
}

function buildSharedAmbientAndTypographyJs(
  isVertical: boolean,
  initialCustomBgKey: string
): string {
  return `
    window.__appliedCustomBgKey = ${JSON.stringify(initialCustomBgKey)};

    window.updateAmbientBackground = function(bgCss, enabled) {
      var layer = document.getElementById("ambient-bg-layer");
      var paperActive = document.body && document.body.dataset && document.body.dataset.paperActive === "1";
      if (!layer) return;
      if (!paperActive && enabled && bgCss) {
        layer.style.background = bgCss;
        layer.style.opacity = "1";
        document.documentElement.style.setProperty("background-color", "transparent", "important");
        document.body.style.setProperty("background-color", "transparent", "important");
      } else {
        layer.style.opacity = "0";
        var hasCustomImg = false;
        var paperLayer = document.getElementById("paper-bg-layer");
        if (paperLayer && paperLayer.style.opacity === "1") hasCustomImg = true;
        var bgTarget = hasCustomImg ? "transparent" : "var(--bg-color)";
        document.documentElement.style.setProperty("background-color", bgTarget, "important");
        document.body.style.setProperty("background-color", bgTarget, "important");
      }
    };

    window.applyTypography = function(config) {
      if (!config) return;
      var root = document.documentElement;
      var target = ${isVertical ? 'document.querySelector(".vertical-container")' : "document.body"};
      if (target) {
        if (config.fontFamily) target.style.fontFamily = config.fontFamily;
        if (config.fontSize) target.style.fontSize = config.fontSize + "px";
        if (config.fontWeight) target.style.fontWeight = config.fontWeight;
        if (config.lineHeight) target.style.lineHeight = config.lineHeight;
      }
      if (config.letterSpacingH) root.style.setProperty("--novel-letter-spacing-h", config.letterSpacingH);
      if (config.letterSpacingV) root.style.setProperty("--novel-letter-spacing-v", config.letterSpacingV);
      if (config.paragraphGapH) root.style.setProperty("--novel-paragraph-gap-h", config.paragraphGapH);
      if (config.paragraphGapV) root.style.setProperty("--novel-paragraph-gap-v", config.paragraphGapV);
      if (config.emptyLineH) root.style.setProperty("--novel-empty-line-h", config.emptyLineH);
      if (config.emptyLineV) root.style.setProperty("--novel-empty-line-v", config.emptyLineV);
      if (config.sidePaddingMobile) root.style.setProperty("--novel-side-padding-mobile", config.sidePaddingMobile);
      if (config.sidePaddingWide) root.style.setProperty("--novel-side-padding-wide", config.sidePaddingWide);
      if (config.contentMaxWidth) root.style.setProperty("--novel-content-max-width", config.contentMaxWidth);
      if (config.textAlign) root.style.setProperty("--novel-text-align", config.textAlign);
      if (config.strongWeight) root.style.setProperty("--novel-strong-weight", config.strongWeight);
      if (config.chapterSoftWeight) root.style.setProperty("--novel-chapter-soft-weight", config.chapterSoftWeight);
      if (config.chapterClassicWeight) root.style.setProperty("--novel-chapter-classic-weight", config.chapterClassicWeight);
      if (config.chapterStrongWeight) root.style.setProperty("--novel-chapter-strong-weight", config.chapterStrongWeight);
      if (config.headerTitleWeight) root.style.setProperty("--novel-header-title-weight", config.headerTitleWeight);

      if (document.body && document.body.dataset) {
        if (config.indentMode) document.body.dataset.indent = config.indentMode;
        if (config.emptyLineMode) document.body.dataset.emptyLines = config.emptyLineMode;
        if (config.chapterStyle) document.body.dataset.chapterStyle = config.chapterStyle;
        document.body.dataset.paperActive = config.paperActive ? "1" : "0";
      }

      var paperVarKeys = [
        ["--bg-color", "bg"],
        ["--text-color", "text"],
        ["--secondary-text-color", "secondary"],
        ["--divider-color", "divider"],
        ["--accent-color", "accent"],
        ["--card-bg", "cardBg"],
        ["--card-border", "cardBorder"],
        ["--glass-shadow", "glassShadow"]
      ];
      if (config.paperActive && config.paperVars) {
        for (var i = 0; i < paperVarKeys.length; i++) {
          root.style.setProperty(paperVarKeys[i][0], config.paperVars[paperVarKeys[i][1]]);
        }
        var amb = document.getElementById("ambient-bg-layer");
        if (amb) amb.style.opacity = "0";
      } else {
        for (var j = 0; j < paperVarKeys.length; j++) {
          root.style.removeProperty(paperVarKeys[j][0]);
        }
      }

      var paperLayer = document.getElementById("paper-bg-layer");
      var paperOverlay = document.getElementById("paper-bg-overlay");
      if (paperLayer && paperOverlay) {
        if (config.customBgActive) {
          if (typeof config.customBgDataUrl === "string" && config.customBgDataUrl.length > 0) {
            paperLayer.style.backgroundImage = 'url("' + config.customBgDataUrl + '")';
            window.__appliedCustomBgKey = config.customBgKey || "";
          } else if (config.customBgDataUrl === null) {
            paperLayer.style.backgroundImage = "none";
            window.__appliedCustomBgKey = "";
          }
          var hasImg = paperLayer.style.backgroundImage && paperLayer.style.backgroundImage !== "none";
          paperLayer.style.backgroundSize = config.customBgFit === "repeat" ? "auto" : "cover";
          paperLayer.style.backgroundRepeat = config.customBgFit === "repeat" ? "repeat" : "no-repeat";
          var blurVal = (config.customBgBlurPx && config.customBgBlurPx > 0) ? ("blur(" + config.customBgBlurPx + "px)") : "none";
          paperLayer.style.filter = blurVal;
          paperLayer.style.webkitFilter = blurVal;
          paperLayer.style.opacity = hasImg ? "1" : "0";
          paperOverlay.style.background = hasImg ? (config.customBgOverlayCss || "transparent") : "transparent";
          paperOverlay.style.opacity = hasImg ? "1" : "0";
          if (hasImg) {
            document.documentElement.style.setProperty("background-color", "transparent", "important");
            document.body.style.setProperty("background-color", "transparent", "important");
          } else {
            document.documentElement.style.setProperty("background-color", "var(--bg-color)", "important");
            document.body.style.setProperty("background-color", "var(--bg-color)", "important");
          }
        } else {
          paperLayer.style.opacity = "0";
          paperOverlay.style.opacity = "0";
          if (config.paperActive) {
            document.documentElement.style.setProperty("background-color", "var(--bg-color)", "important");
            document.body.style.setProperty("background-color", "var(--bg-color)", "important");
          }
        }
      }
    };`
}

interface BuildHtmlOptions {
  chunks: NovelChunkItem[]
  settings: NovelReaderSettings
  initialChunkId?: string | null
  initialPage?: number | null
  title: string
  seriesNav?: SeriesEpisodeNavState | null
  imageCache?: Record<
    string,
    { dataUrl: string; title?: string; author?: string; illustId?: number }
  >
  ambientActive?: boolean
  ambientBgCss?: string
  /** 详情页注入：正文之前的信息区（替代默认 H1 标题） */
  headerHtml?: string
  /** 详情页注入：文末胶囊之后的内容（创作者卡 / 相关作品入口） */
  afterFooterHtml?: string
  /** 覆盖内容区上内边距（沉浸式默认 68，详情页更小） */
  topPadding?: number
  /** 内容区下内边距（详情页浮球 / 底部配件栏避让） */
  bottomPadding?: number
  /** 竖排专用下内边距：不给浮球让位时用它，未传则回退 bottomPadding */
  verticalBottomPadding?: number
  /** 行内标记渲染器；默认沿用 formatPixivRubyToHtml */
  renderInline?: (text: string) => string
  /** 追加到文档样式表末尾的 CSS（详情页的信息区 / 创作者卡） */
  extraCss?: string
  /** 追加到文档脚本末尾的 JS（详情页的 data-* 事件委托） */
  extraJs?: string
  /** 章节翻页器（文末页脚）的色调；未设置时跟随正文强调色 */
  seriesNavTint?: string
}

/**
 * 构建沉浸式横向流式排版 HTML 模板
 */
export function buildHorizontalImmersiveHtml(options: BuildHtmlOptions): string {
  const {
    chunks,
    settings,
    initialChunkId,
    initialPage,
    title,
    seriesNav,
    imageCache,
    ambientActive,
    ambientBgCss: propBgCss,
    headerHtml,
    afterFooterHtml,
    topPadding,
    bottomPadding,
    renderInline,
    extraCss,
    extraJs,
    seriesNavTint,
  } = options
  const tp = buildTypographyPayload(settings, { includeCustomBgDataUrl: true })
  const effectiveAmbientActive = Boolean(ambientActive && !tp.paperActive)
  const hasCustomBgImage = tp.customBgActive && Boolean(tp.customBgDataUrl)
  const ambientBgCss = propBgCss || "transparent"
  const seriesNavTintCss = seriesNavTint || "var(--accent-color)"
  const seriesNavIconTint = seriesNavTint || "systemBlue"
  /** 跳转按钮的图标：SF Symbol 转 PNG（HTML 里不能用 emoji，也没有 img 之外的矢量途径） */
  const jumpIconUrl = getSymbolDataUrl("doc.text", seriesNavIconTint)
  const inlineRenderer = renderInline ?? formatPixivRubyToHtml

  const fontFamily = tp.fontFamily
  const fontWeight = tp.fontWeight
  const lineHeight = tp.lineHeight

  const bodyParts: string[] = []
  let currentPage = 1
  const firstChunk = chunks[0]

  for (const chunk of chunks) {
    if (chunk.type === "newpage") {
      currentPage = chunk.page ?? 1
      bodyParts.push(
        `<div id="${chunk.id}" class="novel-chunk page-divider${chunk === firstChunk ? " page-divider-first" : ""}" data-page="${chunk.page ?? 1}" data-chunk-id="${chunk.id}">
          <span class="page-badge">第 ${chunk.page ?? 1} 页</span>
        </div>`
      )
    } else if (chunk.type === "chapter") {
      bodyParts.push(
        `<div id="${chunk.id}" class="novel-chunk chapter-block" data-page="${currentPage}" data-chunk-id="${chunk.id}">
          <div class="chapter-tag">CHAPTER</div>
          <h2 class="chapter-title">${inlineRenderer(chunk.title ?? "")}</h2>
        </div>`
      )
    } else if (chunk.type === "uploadedimage") {
      const cached = imageCache?.[chunk.id]
      if (cached?.dataUrl) {
        bodyParts.push(
          `<div id="${chunk.id}" class="novel-chunk illust-block" data-page="${currentPage}" data-chunk-id="${chunk.id}">
            <img class="novel-img" src="${cached.dataUrl}" alt="插图" />
          </div>`
        )
      } else {
        bodyParts.push(
          `<div id="${chunk.id}" class="novel-chunk illust-block" data-page="${currentPage}" data-chunk-id="${chunk.id}">
            <div class="illust-placeholder" data-chunk-id="${chunk.id}">
              <div class="illust-spinner"></div>
              <span class="illust-hint">正文插图 #${escapeHtml(chunk.imageId ?? "")}</span>
            </div>
          </div>`
        )
      }
    } else if (chunk.type === "pixivimage") {
      const cached = imageCache?.[chunk.id]
      if (cached?.dataUrl) {
        bodyParts.push(
          `<div id="${chunk.id}" class="novel-chunk illust-block" data-page="${currentPage}" data-chunk-id="${chunk.id}">
            <div class="pixiv-illust-card" onclick="handleOpenIllust(${chunk.illustId})">
              <img class="novel-img" src="${cached.dataUrl}" alt="${escapeHtml(cached.title || "Pixiv 插画")}" />
              ${cached.title ? `<div class="illust-caption"><span class="illust-title">${escapeHtml(cached.title)}</span>${cached.author ? `<span class="illust-author"> · by ${escapeHtml(cached.author)}</span>` : ""}</div>` : ""}
            </div>
          </div>`
        )
      } else {
        bodyParts.push(
          `<div id="${chunk.id}" class="novel-chunk illust-block" data-page="${currentPage}" data-chunk-id="${chunk.id}">
            <div class="illust-placeholder" onclick="handleOpenIllust(${chunk.illustId})" data-chunk-id="${chunk.id}">
              <div class="illust-spinner"></div>
              <span class="illust-hint">Pixiv 插画 #${chunk.illustId}</span>
            </div>
          </div>`
        )
      }
    } else if (chunk.type === "jump") {
      bodyParts.push(
        `<div id="${chunk.id}" class="novel-chunk page-divider" data-page="${currentPage}" data-chunk-id="${chunk.id}">
          <button class="jump-btn" onclick="handleJumpToPage(${chunk.page ?? 1})"><img class="jump-symbol" src="${jumpIconUrl}" alt="" />跳转至第 ${chunk.page ?? 1} 页 →</button>
        </div>`
      )
    } else if (chunk.type === "text") {
      bodyParts.push(
        `<div id="${chunk.id}" class="novel-chunk text-chunk-block" data-page="${currentPage}" data-chunk-id="${chunk.id}">
          ${renderNovelParagraphsHtml(chunk.text || "", inlineRenderer, false)}
        </div>`
      )
    }
  }

  // 结尾：系列翻页器（横排文末）
  let footerHtml = ""
  if (seriesNav?.seriesID) {
    const seriesTitleText = seriesNav.seriesTitle || "系列目录"
    const episodeText = seriesNav.episodeNumber != null ? `（第${seriesNav.episodeNumber}话）` : ""
    const hasPrev = Boolean(seriesNav.hasPrev && seriesNav.prevID)
    const hasNext = Boolean(seriesNav.hasNext && seriesNav.nextID)

    const booksIconUrl = getBooksSymbolDataUrl(seriesNavIconTint)
    const leftIconUrl = getLeftSymbolDataUrl(seriesNavIconTint)
    const rightIconUrl = getRightSymbolDataUrl(seriesNavIconTint)

    footerHtml = `
      <div class="novel-footer-container">
        <div class="novel-end-divider">✦ 本话完 ✦</div>
        <div class="series-nav-bar">
          <button class="series-nav-circle series-nav-prev ${hasPrev ? "" : "hidden"}" ${hasPrev ? `onclick="handleSeriesNav('prev', ${seriesNav.prevID})"` : "disabled"} title="上一话">
            ${leftIconUrl ? `<img class="nav-arrow-symbol" src="${leftIconUrl}" alt="‹" />` : "‹"}
          </button>
          <button class="series-nav-center" onclick="handleSeriesNav('series', ${seriesNav.seriesID})" title="查看系列详情">
            ${booksIconUrl ? `<img class="nav-series-symbol" src="${booksIconUrl}" alt="系列" />` : ""}
            <span class="nav-series-title">${escapeHtml(seriesTitleText)}${escapeHtml(episodeText)}</span>
          </button>
          <button class="series-nav-circle series-nav-next ${hasNext ? "" : "hidden"}" ${hasNext ? `onclick="handleSeriesNav('next', ${seriesNav.nextID})"` : "disabled"} title="下一话">
            ${rightIconUrl ? `<img class="nav-arrow-symbol" src="${rightIconUrl}" alt="›" />` : "›"}
          </button>
        </div>
      </div>
    `
  } else {
    footerHtml = `
      <div class="novel-footer-container">
        <div class="novel-end-divider">✦ 全文完 ✦</div>
      </div>
    `
  }

  const safeInitialChunk = JSON.stringify(initialChunkId || null)
  const safeInitialPage = JSON.stringify(typeof initialPage === "number" ? initialPage : null)

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<style>
${THEME_CSS_VARS}
${buildInitialPaperOverrideCss(tp)}
  * {
    box-sizing: border-box;
    -webkit-touch-callout: default;
  }
  .ambient-bg-layer {
    position: fixed;
    top: 0;
    left: 0;
    width: 100vw;
    height: 100vh;
    z-index: -9999;
    pointer-events: none;
    background: ${ambientBgCss};
    opacity: ${effectiveAmbientActive ? 1 : 0};
    transition: background 0.4s ease, opacity 0.4s ease;
  }
${buildPaperBgLayerCss(tp)}
  html {
    background: ${effectiveAmbientActive || hasCustomBgImage ? "transparent !important" : "var(--bg-color)"};
    margin: 0;
    padding: 0;
  }
  body {
    margin: 0;
    padding: 0;
    background: ${effectiveAmbientActive || hasCustomBgImage ? "transparent !important" : "var(--bg-color)"};
    color: var(--text-color);
    -webkit-text-size-adjust: 100%;
    -webkit-user-select: text;
    user-select: text;
    overflow-x: hidden;
    overflow-y: auto;
    -webkit-overflow-scrolling: touch;
    font-family: ${fontFamily};
    font-size: ${settings.fontSize}px;
    font-weight: ${fontWeight};
    line-height: ${lineHeight};
    letter-spacing: var(--novel-letter-spacing-h, 0.03em);
    hanging-punctuation: allow-end last;
    text-autospace: normal;
  }

  .immersive-content-wrapper {
    width: 100%;
    max-width: var(--novel-content-max-width, none);
    margin-left: auto;
    margin-right: auto;
    box-sizing: border-box;
    padding-top: 68px;
    padding-bottom: 100px;
    padding-left: max(var(--novel-side-padding-wide, 24px), env(safe-area-inset-left));
    padding-right: max(var(--novel-side-padding-wide, 24px), env(safe-area-inset-right));
  }

  @media (max-width: 480px) {
    .immersive-content-wrapper {
      padding-top: 64px;
      padding-bottom: 90px;
      padding-left: max(var(--novel-side-padding-mobile, 18px), env(safe-area-inset-left));
      padding-right: max(var(--novel-side-padding-mobile, 18px), env(safe-area-inset-right));
    }
  }

  .novel-header-title {
    font-size: 1.45em;
    font-weight: var(--novel-header-title-weight, 700);
    margin-bottom: 32px;
    color: var(--text-color);
    line-height: 1.35;
    border-bottom: 1px solid var(--divider-color);
    padding-bottom: 18px;
  }

  .paragraph {
    margin: 0 0 var(--novel-paragraph-gap-h, 1.15em) 0;
    word-wrap: break-word;
    word-break: break-word;
    text-align: var(--novel-text-align, justify);
    line-break: strict;
    hanging-punctuation: allow-end last;
  }
  body[data-indent="one"] .paragraph:not([data-has-indent="1"]) {
    text-indent: 1em;
  }
  body[data-indent="two"] .paragraph:not([data-has-indent="1"]) {
    text-indent: 2em;
  }
  body[data-indent="four"] .paragraph:not([data-has-indent="1"]) {
    text-indent: 4em;
  }
  .empty-line {
    height: var(--novel-empty-line-h, 1.1em);
  }
  body[data-empty-lines="collapse"] .empty-line-extra {
    display: none;
  }

  .chapter-block {
    margin: 40px 0 24px 0;
    padding: 12px 16px;
    border-left: 4px solid var(--accent-color);
    background: color-mix(in srgb, var(--accent-color) 6%, transparent);
    border-radius: 0 8px 8px 0;
  }
  .chapter-tag {
    font-size: 0.72em;
    font-weight: 700;
    letter-spacing: 0.08em;
    color: var(--accent-color);
    margin-bottom: 4px;
  }
  .chapter-title {
    margin: 0;
    font-size: 1.28em;
    font-weight: var(--novel-chapter-classic-weight, 700);
    color: var(--text-color);
  }
  .chapter-title strong {
    font-weight: var(--novel-chapter-strong-weight, 800);
  }
  /* 章节样式：典雅居中 */
  body[data-chapter-style="centered"] .chapter-block {
    margin: 44px 0 28px 0;
    padding: 8px;
    border-left: none;
    background: transparent;
    border-radius: 0;
    text-align: center;
  }
  body[data-chapter-style="centered"] .chapter-tag {
    display: none;
  }
  body[data-chapter-style="centered"] .chapter-title {
    font-size: 1.26em;
    font-weight: var(--novel-chapter-soft-weight, 600);
    letter-spacing: 0.06em;
  }
  /* 章节样式：极简留白 */
  body[data-chapter-style="minimal"] .chapter-block {
    margin: 40px 0 20px 0;
    padding: 0 0 10px 0;
    border-left: none;
    background: transparent;
    border-radius: 0;
    border-bottom: 1px solid var(--divider-color);
  }
  body[data-chapter-style="minimal"] .chapter-tag {
    display: none;
  }
  body[data-chapter-style="minimal"] .chapter-title {
    font-size: 1.24em;
    font-weight: var(--novel-chapter-soft-weight, 600);
  }

  .page-divider {
    margin: 36px 0 24px 0;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 12px;
  }
  /* 正文首个分页标记（多页小说的第 1 页）：上边距压到 12px，
     避免正文顶端凭空多出 36px 空白；仅横排版生效，竖排版无此定义。 */
  .page-divider-first {
    margin-top: 12px;
  }
  .page-divider::before, .page-divider::after {
    content: "";
    flex: 1;
    height: 1px;
    background: var(--divider-color);
  }
  .page-badge {
    font-size: 0.8em;
    color: var(--secondary-text-color);
    padding: 3px 12px;
    border-radius: 12px;
    background: rgba(128, 128, 128, 0.08);
  }

  .illust-block {
    margin: 28px 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
  }
  .novel-img {
    max-width: 100%;
    max-height: 75vh;
    border-radius: 12px;
    box-shadow: 0 4px 18px rgba(0, 0, 0, 0.12);
    object-fit: contain;
  }
  .pixiv-illust-card {
    display: flex;
    flex-direction: column;
    align-items: center;
    cursor: pointer;
  }
  .illust-caption {
    margin-top: 10px;
    font-size: 0.82em;
    text-align: center;
    color: var(--accent-color);
  }
  .illust-author {
    color: var(--secondary-text-color);
  }
  .illust-placeholder {
    width: 100%;
    max-width: 380px;
    height: 180px;
    background: rgba(128, 128, 128, 0.08);
    border: 1px dashed var(--divider-color);
    border-radius: 12px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
  }
  .illust-spinner {
    width: 24px;
    height: 24px;
    border: 2px solid var(--divider-color);
    border-top-color: var(--accent-color);
    border-radius: 50%;
    animation: spin 0.8s linear infinite;
  }
  @keyframes spin {
    to { transform: rotate(360deg); }
  }
  .illust-hint {
    font-size: 0.78em;
    color: var(--secondary-text-color);
  }

  .jump-btn {
    background: color-mix(in srgb, ${seriesNavTintCss} 8%, transparent);
    color: ${seriesNavTintCss};
    border: 1px solid ${seriesNavTintCss};
    border-radius: 8px;
    padding: 8px 16px;
    font-size: 0.88em;
    cursor: pointer;
  }
  .jump-symbol {
    width: 1.05em;
    height: 1.05em;
    object-fit: contain;
    vertical-align: -0.15em;
    margin-right: 5px;
  }

  ruby rt {
    font-size: 0.55em;
    color: var(--secondary-text-color);
  }
  a {
    color: var(--accent-color);
    text-decoration: underline;
  }
  /* pixiv 行内样式：WebView 化之后才具备渲染能力（官方仅 b / i / emphasismark） */
  strong { font-weight: var(--novel-strong-weight, 600); }
  em { font-style: italic; }
  /* 着重号：符号由标记自带（--em-mark），横排简体中文画在字下方 */
  .novel-emphasis {
    font-style: normal;
    -webkit-text-emphasis: var(--em-mark, '・');
    text-emphasis: var(--em-mark, '・');
    -webkit-text-emphasis-position: under right;
    text-emphasis-position: under right;
  }
  a.novel-link { color: var(--accent-color); }

  .novel-footer-container {
    margin-top: 24px;
    padding-top: 24px;
    border-top: 1px solid var(--divider-color);
    display: flex;
    flex-direction: column;
    align-items: center;
  }
  .novel-end-divider {
    font-size: 0.88em;
    letter-spacing: 0.2em;
    color: var(--secondary-text-color);
    margin-bottom: 24px;
  }
  .series-nav-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    width: 100%;
    max-width: 520px;
  }
  .series-nav-circle {
    width: 44px;
    height: 44px;
    border-radius: 22px;
    background: var(--card-bg);
    border: 0.5px solid var(--card-border);
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--accent-color);
    cursor: pointer;
    -webkit-backdrop-filter: blur(25px) saturate(190%);
    backdrop-filter: blur(25px) saturate(190%);
    box-shadow: var(--glass-shadow);
    flex-shrink: 0;
    transition: opacity 0.15s ease;
  }
  .series-nav-circle.hidden {
    visibility: hidden;
    pointer-events: none;
  }
  .series-nav-center {
    flex: 1;
    max-width: 380px;
    margin: 0 12px;
    height: 44px;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 0 16px;
    border-radius: 22px;
    background: var(--card-bg);
    border: 0.5px solid var(--card-border);
    color: var(--accent-color);
    font-size: 0.9em;
    font-weight: 600;
    cursor: pointer;
    overflow: hidden;
    -webkit-backdrop-filter: blur(25px) saturate(190%);
    backdrop-filter: blur(25px) saturate(190%);
    box-shadow: var(--glass-shadow);
  }
  .nav-series-symbol {
    width: 17px;
    height: 17px;
    object-fit: contain;
    flex-shrink: 0;
    vertical-align: middle;
  }
  .nav-arrow-symbol {
    width: 17px;
    height: 17px;
    object-fit: contain;
    flex-shrink: 0;
    vertical-align: middle;
  }
  .nav-series-title {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* 文末章节翻页器：跟随自定义色调（未开启时回退到正文强调色） */
  .series-nav-circle,
  .series-nav-center,
  .series-nav-circle-vertical,
  .series-nav-center-vertical {
    color: ${seriesNavTintCss};
  }
${extraCss ?? ""}
</style>
</head>
<body${buildBodyDataAttrs(tp)}>
  <div id="ambient-bg-layer" class="ambient-bg-layer"></div>
  <div id="paper-bg-layer" class="paper-bg-layer"></div>
  <div id="paper-bg-overlay" class="paper-bg-overlay"></div>
  <div class="immersive-content-wrapper"${contentPaddingStyle(topPadding, bottomPadding)}>
    <div id="novel-top-anchor" class="novel-chunk" data-page="1" data-chunk-id="novel-top-anchor"></div>
    ${headerHtml !== undefined ? headerHtml : `<h1 class="novel-header-title">${escapeHtml(title)}</h1>`}
    ${bodyParts.join("\n")}
    ${footerHtml}
    ${afterFooterHtml ?? ""}
  </div>

  <script>
    var targetChunkId = ${safeInitialChunk};
    var targetPage = ${safeInitialPage};
${buildSharedAmbientAndTypographyJs(false, hasCustomBgImage ? tp.customBgKey : "")}

    function handleOpenIllust(illustId) {
      if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.openIllust) {
        window.webkit.messageHandlers.openIllust.postMessage({ illustId: illustId });
      }
    }

    function handleJumpToPage(page) {
      if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.jumpToPage) {
        window.webkit.messageHandlers.jumpToPage.postMessage({ page: page });
      }
    }

    function handleSeriesNav(action, id) {
      if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.onSeriesNav) {
        window.webkit.messageHandlers.onSeriesNav.postMessage({ action: action, id: id });
      }
    }

    window.updateSeriesNav = function(nav) {
      if (!nav || !nav.seriesID) return;
      var container = document.querySelector(".series-nav-bar");
      if (!container) return;
      var prevBtn = container.querySelector(".series-nav-prev");
      var nextBtn = container.querySelector(".series-nav-next");
      var titleSpan = container.querySelector(".nav-series-title");
      if (titleSpan) {
        var epText = nav.episodeNumber != null ? "（第" + nav.episodeNumber + "话）" : "";
        titleSpan.innerText = (nav.seriesTitle || "系列目录") + epText;
      }
      if (prevBtn) {
        if (nav.hasPrev && nav.prevID) {
          prevBtn.classList.remove("hidden");
          prevBtn.onclick = function() { handleSeriesNav("prev", nav.prevID); };
        } else {
          prevBtn.classList.add("hidden");
          prevBtn.onclick = null;
        }
      }
      if (nextBtn) {
        if (nav.hasNext && nav.nextID) {
          nextBtn.classList.remove("hidden");
          nextBtn.onclick = function() { handleSeriesNav("next", nav.nextID); };
        } else {
          nextBtn.classList.add("hidden");
          nextBtn.onclick = null;
        }
      }
    };

    function handleLinkClick(url) {
      if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.openLink) {
        window.webkit.messageHandlers.openLink.postMessage({ url: url });
      }
    }

    window.pendingImages = window.pendingImages || {};

    function applyImageToDom(chunkId, info) {
      if (!chunkId || !info || !info.dataUrl) return false;
      var container = document.getElementById(chunkId) || document.querySelector('[data-chunk-id="' + chunkId + '"]');
      if (!container) return false;

      if (info.illustId) {
        var captionHtml = '';
        if (info.title) {
          captionHtml = '<div class="illust-caption"><span class="illust-title">' + (info.title || '') + '</span>' + (info.author ? '<span class="illust-author"> · by ' + (info.author || '') + '</span>' : '') + '</div>';
        }
        container.innerHTML = '<div class="pixiv-illust-card" onclick="handleOpenIllust(' + info.illustId + ')">' +
          '<img class="novel-img" src="' + info.dataUrl + '" alt="' + (info.title || '插图') + '" />' +
          captionHtml +
          '</div>';
      } else {
        container.innerHTML = '<img class="novel-img" src="' + info.dataUrl + '" alt="正文插图" />';
      }
      // 插图要解码完高度才确定，落位一次，避免恢复 / 当前位置被推走
      var img = container.querySelector(".novel-img");
      if (img && !img.complete) img.addEventListener("load", alignToAnchor, { once: true });
      return true;
    }

    function flushPendingImages() {
      if (!window.pendingImages) return;
      var keys = Object.keys(window.pendingImages);
      var applied = 0;
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i];
        if (window.pendingImages[k]) {
          var success = applyImageToDom(k, window.pendingImages[k]);
          if (success) {
            applied++;
            delete window.pendingImages[k];
          }
        }
      }
      if (applied === 0) return;
      // 插图回填会改变文档高度，按锚点重新落位
      alignToAnchor();
    }

    window.updateNovelImage = function(chunkId, dataUrl, title, author, illustId) {
      var info = { dataUrl: dataUrl, title: title, author: author, illustId: illustId };
      // 节点还没渲染出来就挂起，等 readerReady 的 flushPendingImages 统一回填
      if (applyImageToDom(chunkId, info)) return;
      window.pendingImages[chunkId] = info;
    };

    function notifyReaderReady() {
      flushPendingImages();
      if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.readerReady) {
        window.webkit.messageHandlers.readerReady.postMessage({});
      }
    }

    function resolveRestoreTarget() {
      if (targetChunkId && /^chunk-[0-9]+$/.test(targetChunkId)) return targetChunkId;
      if (typeof targetPage === "number" && targetPage > 1) return "page-" + targetPage;
      return null;
    }

    // ── 进度模型 ──
    // anchorId / anchorPage 是「当前读到哪」的唯一真源，两者取自同一个块。
    // 只有用户手势滚动结束（onScrollEnd）与显式跳转（__novelJump）会改写它们；
    // 程序定位、布局 clamp 一律不动，所以不需要抑制窗口或跳变白名单。
    var anchorId = resolveRestoreTarget();
    var anchorPage = typeof targetPage === "number" && targetPage > 0 ? targetPage : 1;
    // 块内偏移：落账那一刻，当前块顶边在视口上方多少（通常为负）。
    // 带上它，重定位才能停在「读到第几行」，而不是每次都回到块首。
    var anchorOffset = 0;

    function scrollToNovelStart() {
      window.scrollTo(0, 0);
    }

    // 视口就绪判定：WebView 被移出可见层级（切 tab / 转场）时视口高度会掉到 0，
    // 这时 scrollBy 会被浏览器 clamp 到「文档高度 - 视口高度」≈ 文末。
    function isViewportReady() {
      var doc = document.documentElement;
      var vh = window.innerHeight || (doc && doc.clientHeight) || 0;
      if (vh < 2) return false;
      var sh = Math.max(
        (document.body && document.body.scrollHeight) || 0,
        (doc && doc.scrollHeight) || 0
      );
      return sh > vh + 1;
    }

    // 落位重试：视口未就绪 / 落位后仍被 clamp 时按帧重试，直到位置对得上。
    var alignRaf = 0;
    var alignRetries = 0;
    var ALIGN_MAX_RETRIES = 30;
    var commitOnAlign = false;

    function cancelPendingAlign() {
      if (alignRaf) {
        cancelAnimationFrame(alignRaf);
        alignRaf = 0;
      }
      alignRetries = 0;
    }

    function scheduleAlignRetry() {
      if (alignRaf) return;
      if (alignRetries >= ALIGN_MAX_RETRIES) {
        alignRetries = 0;
        // 放弃重试：落位没成功就不落账，免得把被 clamp 到的文末写成用户位置
        commitOnAlign = false;
        return;
      }
      alignRetries++;
      alignRaf = requestAnimationFrame(alignToAnchorStep);
    }

    function settleAlign() {
      if (!commitOnAlign) return;
      commitOnAlign = false;
      commitAnchor(true);
    }

    function alignToAnchorStep() {
      alignRaf = 0;
      if (!anchorId) {
        anchorOffset = 0;
        scrollToNovelStart();
        settleAlign();
        return;
      }
      var el = document.getElementById(anchorId);
      if (!el) {
        // 存档指向的块在新文档里不存在（换章 / 页数变少）：退回文首。
        // 不能静默 return，否则位置会停在原处，极端情况下就是文末。
        anchorId = null;
        anchorPage = 1;
        anchorOffset = 0;
        scrollToNovelStart();
        settleAlign();
        return;
      }
      if (!isViewportReady()) {
        scheduleAlignRetry();
        return;
      }
      var delta = el.getBoundingClientRect().top - anchorOffset;
      if (Math.abs(delta) > 1) window.scrollBy(0, delta);
      // 落位后校验：仍对不上说明被浏览器 clamp 了，文档 / 视口还没到最终形态
      if (Math.abs(el.getBoundingClientRect().top - anchorOffset) > 2) {
        scheduleAlignRetry();
        return;
      }
      settleAlign();
    }

    // 按锚点 + 块内偏移精确还原；幂等 —— 位置本来就对时 delta 为 0，一像素都不动。
    function alignToAnchor() {
      cancelPendingAlign();
      alignToAnchorStep();
    }
    window.__novelAlign = alignToAnchor;

    // 显式跳转 = 改写锚点 + 落位 + 落位成功后把真实块立刻落账。
    // 少了最后一步，「跳页」之后进度会退化成只有 page（没有 chunk）；
    // 但落位没成功时不能落账 —— 那会把被 clamp 到的文末写成用户位置。
    window.__novelJump = function(targetId) {
      if (!targetId || !document.getElementById(targetId)) return false;
      anchorId = targetId;
      anchorOffset = 0;   // 跳转 = 把目标块顶边放到视口顶
      commitOnAlign = true;
      alignToAnchor();
      return true;
    };

    var touched = false;
    var scrolledSinceTouch = false;
    var clampGuardY = -1;

    // 文末哨兵：没有手指参与、却贴在文末、且锚点块并不在视口顶 —— 说明滚动位置
    // 是被浏览器 clamp 过去的（隐藏期间 / 文档变短），按锚点拉回来。
    function detectClamp() {
      if (touched || alignRaf || !anchorId) return;
      if (!isViewportReady()) return;
      var maxScroll = Math.max(
        Math.max(
          (document.body && document.body.scrollHeight) || 0,
          (document.documentElement && document.documentElement.scrollHeight) || 0
        ) - (window.innerHeight || document.documentElement.clientHeight || 0),
        0
      );
      if (maxScroll <= 0) return;
      var y = window.scrollY || window.pageYOffset || 0;
      if (y < maxScroll - 2) return;
      if (clampGuardY === y) return;   // 同一位置只试一次，避免自激
      clampGuardY = y;
      var el = document.getElementById(anchorId);
      if (!el) return;
      if (Math.abs(el.getBoundingClientRect().top - anchorOffset) > 2) alignToAnchor();
    }

    window.addEventListener("scroll", function() {
      if (touched) scrolledSinceTouch = true;
      else detectClamp();
    }, { passive: true });

    document.addEventListener("touchstart", function() {
      touched = true;
      scrolledSinceTouch = false;
      clampGuardY = -1;
      // 用户接手：不再替它落位 / 落账
      cancelPendingAlign();
      commitOnAlign = false;
    }, { passive: true });

    // 页面重新可见（切回 tab / 从后台回来）时按锚点回位一次：
    // 隐藏期间滚动位置可能被浏览器 clamp 到文末，而宽度没变不会触发 resize。
    window.__novelResume = function() {
      clampGuardY = -1;
      alignToAnchor();
    };
    document.addEventListener("visibilitychange", function() {
      if (document.visibilityState === "visible" && window.__novelResume) {
        window.__novelResume();
      }
    });

    document.addEventListener("touchend", function() {
      // 纯点击没带动滚动：立刻撤销触摸标记，免得随后的程序滚动被当成用户滚动
      if (!scrolledSinceTouch) touched = false;
    }, { passive: true });

    // scrollend 是「惯性真正停下」的原生信号；没有它的老 WebKit 退回滚动停表。
    // 全文只此一处时间常量。
    var scrollEndTimer = null;
    function onScrollEnd() {
      if (!touched) return;   // 程序定位 / 布局 clamp 触发的滚动：不写进度
      touched = false;
      commitAnchor();
    }
    if ("onscrollend" in window) {
      window.addEventListener("scrollend", onScrollEnd);
      document.addEventListener("scrollend", onScrollEnd);
    } else {
      window.addEventListener("scroll", function() {
        if (scrollEndTimer) clearTimeout(scrollEndTimer);
        scrollEndTimer = setTimeout(onScrollEnd, 200);
      }, { passive: true });
    }

    document.addEventListener("click", function(e) {
      var selection = window.getSelection();
      if (selection && selection.toString().trim().length > 0) return;
      var target = e.target;
      // 行内链接 / 外链卡片：data-href 是唯一真源（不用 javascript: 伪协议，避免被拦截）
      var linkEl = target.closest(".novel-link");
      if (linkEl) {
        var href = linkEl.getAttribute("data-href");
        if (href) handleLinkClick(href);
        return;
      }
      if (target.closest("button") || target.closest("a") || target.closest(".pixiv-illust-card")) {
        return;
      }
      if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.toggleControls) {
        window.webkit.messageHandlers.toggleControls.postMessage({});
      }
    });

    // 上次已经发给原生侧的 "chunk|page"，用来避免重复消息
    var sentKey = "";

    function flushProgress(force) {
      var chunk = anchorId || null;
      var page = anchorPage > 0 ? anchorPage : 1;
      var key = (chunk || "") + "|" + page;
      if (!force && key === sentKey) return;
      sentKey = key;
      if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.onProgressChange) {
        window.webkit.messageHandlers.onProgressChange.postMessage({
          page: page,
          chunkId: chunk
        });
      }
    }

    // 记录口径：只认正文文字块（chunk-N）。视口顶部所在的块视为当前块，
    // 分页线 / 插图 / 顶部锚点一律不作为锚点；页码取当前块的 data-page。
    // 同时记下该块顶边在视口上方多少（anchorOffset），重定位才能停在块内原处。
    function chunkAtViewportStart() {
      var nodes = document.querySelectorAll('[data-chunk-id^="chunk-"]');
      if (nodes.length === 0) return null;
      // 视口已在文首
      if (nodes[0].getBoundingClientRect().top >= 2) return null;
      for (var i = 0; i < nodes.length; i++) {
        if (nodes[i].getBoundingClientRect().bottom > 2) return nodes[i];
      }
      // 回弹越过文末：按最后一块算
      return nodes[nodes.length - 1];
    }

    // 用户滚动结束（onScrollEnd）或显式跳转（__novelJump）后调用：
    // 把视口当前块写进锚点并上报，chunk 与 page 取自同一个块。
    function commitAnchor(force) {
      var current = chunkAtViewportStart();
      if (!current) {
        anchorId = null;
        anchorPage = 1;
        anchorOffset = 0;
        flushProgress(force);
        return;
      }
      var chunkId = current.getAttribute("data-chunk-id");
      if (!chunkId) return;
      var pageAttr = parseInt(current.getAttribute("data-page"), 10);
      anchorId = chunkId;
      anchorPage = isNaN(pageAttr) || pageAttr <= 0 ? 1 : pageAttr;
      anchorOffset = current.getBoundingClientRect().top;
      flushProgress(force);
    }

    // 只有「宽度变了」才是真的重排（旋转 / 分栏 / 换字号），才需要按锚点重定位。
    // 高度变化（安全区重算、顶栏底栏收放）不改文字坐标：浏览器会自己维持 scrollTop，
    // 我们去插手只会把阅读位置拽回上次落账的地方 —— 配件栏一收一弹就跳的根源就在这里。
    var lastLayoutWidth = window.innerWidth;
    window.addEventListener("resize", function() {
      if (Math.abs(window.innerWidth - lastLayoutWidth) < 1) return;
      lastLayoutWidth = window.innerWidth;
      alignToAnchor();
    });

    // 首次落位：文档结构就绪一次，字体度量稳定再一次（字体变了行高就变）。
    function startReader() {
      notifyReaderReady();
      alignToAnchor();
      if (document.fonts && document.fonts.ready) {
        document.fonts.ready.then(alignToAnchor).catch(function() {});
      }
    }
    if (document.readyState === "loading") {
      window.addEventListener("DOMContentLoaded", startReader);
    } else {
      startReader();
    }
    // 图片 / 字体到位后排版才最终稳定（竖排尤其明显），再落位一次；
    // 用户已经开读就不打扰。
    window.addEventListener("load", function() {
      if (!touched) alignToAnchor();
    });
  ${extraJs ?? ""}
  </script>
</body>
</html>`
}

/**
 * 构建沉浸式竖向文库本直书排版 HTML 模板（从右向左翻阅，日式传统文库本排版）
 */
export function buildVerticalImmersiveHtml(options: BuildHtmlOptions): string {
  const {
    chunks,
    settings,
    initialChunkId,
    initialPage,
    title,
    seriesNav,
    imageCache,
    ambientActive,
    ambientBgCss: propBgCss,
    headerHtml,
    afterFooterHtml,
    topPadding,
    bottomPadding,
    renderInline,
    extraCss,
    extraJs,
    seriesNavTint,
  } = options
  const tp = buildTypographyPayload(settings, { includeCustomBgDataUrl: true })
  const effectiveAmbientActive = Boolean(ambientActive && !tp.paperActive)
  const hasCustomBgImage = tp.customBgActive && Boolean(tp.customBgDataUrl)
  const ambientBgCss = propBgCss || "transparent"
  const seriesNavTintCss = seriesNavTint || "var(--accent-color)"
  const seriesNavIconTint = seriesNavTint || "systemBlue"
  /** 跳转按钮的图标：SF Symbol 转 PNG（HTML 里不能用 emoji，也没有 img 之外的矢量途径） */
  const jumpIconUrl = getSymbolDataUrl("doc.text", seriesNavIconTint)
  const inlineRenderer = renderInline ?? formatPixivRubyToHtml

  const fontFamily = tp.fontFamily
  const fontWeight = tp.fontWeight
  const lineHeight = tp.lineHeight

  const bodyParts: string[] = []
  let currentPage = 1
  const firstChunk = chunks[0]

  for (const chunk of chunks) {
    if (chunk.type === "newpage") {
      currentPage = chunk.page ?? 1
      bodyParts.push(
        `<div id="${chunk.id}" class="novel-chunk page-divider${chunk === firstChunk ? " page-divider-first" : ""}" data-page="${chunk.page ?? 1}" data-chunk-id="${chunk.id}">
          <span class="page-badge">第 ${chunk.page ?? 1} 页</span>
        </div>`
      )
    } else if (chunk.type === "chapter") {
      bodyParts.push(
        `<div id="${chunk.id}" class="novel-chunk chapter-block" data-page="${currentPage}" data-chunk-id="${chunk.id}">
          <div class="chapter-tag">CHAPTER</div>
          <h2 class="chapter-title">${inlineRenderer(chunk.title ?? "")}</h2>
        </div>`
      )
    } else if (chunk.type === "uploadedimage") {
      const cached = imageCache?.[chunk.id]
      if (cached?.dataUrl) {
        bodyParts.push(
          `<div id="${chunk.id}" class="novel-chunk illust-block" data-page="${currentPage}" data-chunk-id="${chunk.id}">
            <img class="novel-img" src="${cached.dataUrl}" alt="插图" />
          </div>`
        )
      } else {
        bodyParts.push(
          `<div id="${chunk.id}" class="novel-chunk illust-block" data-page="${currentPage}" data-chunk-id="${chunk.id}">
            <div class="illust-placeholder" data-chunk-id="${chunk.id}">
              <div class="illust-spinner"></div>
              <span class="illust-hint">正文插图 #${escapeHtml(chunk.imageId ?? "")}</span>
            </div>
          </div>`
        )
      }
    } else if (chunk.type === "pixivimage") {
      const cached = imageCache?.[chunk.id]
      if (cached?.dataUrl) {
        bodyParts.push(
          `<div id="${chunk.id}" class="novel-chunk illust-block" data-page="${currentPage}" data-chunk-id="${chunk.id}">
            <div class="pixiv-illust-card" onclick="handleOpenIllust(${chunk.illustId})">
              <img class="novel-img" src="${cached.dataUrl}" alt="${escapeHtml(cached.title || "Pixiv 插画")}" />
              ${cached.title ? `<div class="illust-caption"><span class="illust-title">${escapeHtml(cached.title)}</span>${cached.author ? `<span class="illust-author"> · by ${escapeHtml(cached.author)}</span>` : ""}</div>` : ""}
            </div>
          </div>`
        )
      } else {
        bodyParts.push(
          `<div id="${chunk.id}" class="novel-chunk illust-block" data-page="${currentPage}" data-chunk-id="${chunk.id}">
            <div class="illust-placeholder" onclick="handleOpenIllust(${chunk.illustId})" data-chunk-id="${chunk.id}">
              <div class="illust-spinner"></div>
              <span class="illust-hint">Pixiv 插画 #${chunk.illustId}</span>
            </div>
          </div>`
        )
      }
    } else if (chunk.type === "jump") {
      bodyParts.push(
        `<div id="${chunk.id}" class="novel-chunk page-divider" data-page="${currentPage}" data-chunk-id="${chunk.id}">
          <button class="jump-btn" onclick="handleJumpToPage(${chunk.page ?? 1})"><img class="jump-symbol" src="${jumpIconUrl}" alt="" />跳转至第 ${chunk.page ?? 1} 页 ↓</button>
        </div>`
      )
    } else if (chunk.type === "text") {
      bodyParts.push(
        `<div id="${chunk.id}" class="novel-chunk text-chunk-block" data-page="${currentPage}" data-chunk-id="${chunk.id}">
          ${renderNovelParagraphsHtml(chunk.text || "", inlineRenderer, true)}
        </div>`
      )
    }
  }

  // 结尾：系列翻页器（文库本最左侧文末，纯正纵列直书立柱方案 A）
  let footerHtml = ""
  if (seriesNav?.seriesID) {
    const seriesTitleText = seriesNav.seriesTitle || "系列目录"
    const episodeText = seriesNav.episodeNumber != null ? `（第${seriesNav.episodeNumber}话）` : ""
    const hasPrev = Boolean(seriesNav.hasPrev && seriesNav.prevID)
    const hasNext = Boolean(seriesNav.hasNext && seriesNav.nextID)

    const booksIconUrl = getBooksSymbolDataUrl(seriesNavIconTint)
    const upIconUrl = getUpSymbolDataUrl(seriesNavIconTint)
    const downIconUrl = getDownSymbolDataUrl(seriesNavIconTint)

    footerHtml = `
      <div class="novel-footer-vertical">
        <!-- 第一列（右）：竖排 本话完 -->
        <div class="novel-end-divider-vertical">✦ 本话完 ✦</div>

        <!-- 第二列（左）：纵列直书章节切换立柱 -->
        <div class="series-nav-bar-vertical">
          <!-- 上一话：chevron.up -->
          <button class="series-nav-circle-vertical series-nav-prev ${hasPrev ? "" : "hidden"}" ${hasPrev ? `onclick="handleSeriesNav('prev', ${seriesNav.prevID})"` : "disabled"} title="上一话">
            ${upIconUrl ? `<img class="nav-arrow-symbol" src="${upIconUrl}" alt="‹" />` : "‹"}
          </button>

          <!-- 系列胶囊（竖立立柱）：books.vertical + 竖排直书标题 -->
          <button class="series-nav-center-vertical" onclick="handleSeriesNav('series', ${seriesNav.seriesID})" title="查看系列详情">
            ${booksIconUrl ? `<img class="nav-series-symbol-vertical" src="${booksIconUrl}" alt="系列" />` : ""}
            <span class="nav-series-title-vertical">${escapeHtml(seriesTitleText)}${escapeHtml(episodeText)}</span>
          </button>

          <!-- 下一话：chevron.down -->
          <button class="series-nav-circle-vertical series-nav-next ${hasNext ? "" : "hidden"}" ${hasNext ? `onclick="handleSeriesNav('next', ${seriesNav.nextID})"` : "disabled"} title="下一话">
            ${downIconUrl ? `<img class="nav-arrow-symbol" src="${downIconUrl}" alt="›" />` : "›"}
          </button>
        </div>
      </div>
    `
  } else {
    footerHtml = `
      <div class="novel-footer-vertical">
        <div class="novel-end-divider-vertical">✦ 全文完 ✦</div>
      </div>
    `
  }

  const safeInitialChunk = JSON.stringify(initialChunkId || null)
  const safeInitialPage = JSON.stringify(typeof initialPage === "number" ? initialPage : null)

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<style>
${THEME_CSS_VARS}
${buildInitialPaperOverrideCss(tp)}
  * {
    box-sizing: border-box;
    -webkit-touch-callout: default;
  }
  .ambient-bg-layer {
    position: fixed;
    top: 0;
    left: 0;
    width: 100vw;
    height: 100vh;
    z-index: -9999;
    pointer-events: none;
    background: ${ambientBgCss};
    opacity: ${effectiveAmbientActive ? 1 : 0};
    transition: background 0.4s ease, opacity 0.4s ease;
  }
${buildPaperBgLayerCss(tp)}
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: ${effectiveAmbientActive || hasCustomBgImage ? "transparent !important" : "var(--bg-color)"};
    color: var(--text-color);
    -webkit-text-size-adjust: 100%;
    -webkit-user-select: text;
    user-select: text;
  }

  .vertical-container {
    width: 100%;
    height: 100%;
    min-height: 100%;
    box-sizing: border-box;
    padding-top: ${verticalPaddingPx(topPadding, 76)};
    padding-bottom: ${verticalPaddingPx(options.verticalBottomPadding ?? bottomPadding, 64)};
    padding-left: max(var(--novel-side-padding-wide, 24px), env(safe-area-inset-left));
    padding-right: max(var(--novel-side-padding-wide, 24px), env(safe-area-inset-right));
    overflow-x: auto;
    overflow-y: hidden;
    -webkit-overflow-scrolling: touch;
    writing-mode: vertical-rl;
    -webkit-writing-mode: vertical-rl;
    /* mixed：CJK 标点改用竖排字形（…… 竖排、—— 竖线、括号竖形），拉丁字母与数字旋转 90°；upright 会把它们强行直立、方向全错 */
    text-orientation: mixed;
    -webkit-text-orientation: mixed;
    font-family: ${fontFamily};
    font-size: ${settings.fontSize}px;
    font-weight: ${fontWeight};
    line-height: ${lineHeight};
    letter-spacing: var(--novel-letter-spacing-v, 0.06em);
    hanging-punctuation: allow-end last;
    text-autospace: normal;
    display: inline-block;
  }

  .vertical-title-section {
    margin: 0 36px 0 16px;
    display: inline-block;
    height: 100%;
    vertical-align: top;
  }

  .vertical-header-title {
    font-size: 1.4em;
    font-weight: var(--novel-header-title-weight, 700);
    color: var(--text-color);
    line-height: 1.4;
    margin: 0;
    border-left: 2px solid var(--divider-color);
    padding-left: 14px;
    letter-spacing: 0.08em;
  }

  .text-chunk-block {
    display: inline-block;
    height: 100%;
    vertical-align: top;
  }

  .paragraph {
    margin: 0 var(--novel-paragraph-gap-v, 10px);
    white-space: pre-wrap;
    line-break: strict;
    word-break: break-all;
    hanging-punctuation: allow-end last;
  }
  body[data-indent="one"] .paragraph:not([data-has-indent="1"]) {
    text-indent: 1em;
  }
  body[data-indent="two"] .paragraph:not([data-has-indent="1"]) {
    text-indent: 2em;
  }
  body[data-indent="four"] .paragraph:not([data-has-indent="1"]) {
    text-indent: 4em;
  }
  .tcy {
    -webkit-text-combine: horizontal;
    text-combine-upright: all;
  }
  .empty-line {
    width: var(--novel-empty-line-v, 14px);
    height: 100%;
    display: inline-block;
  }
  body[data-empty-lines="collapse"] .empty-line-extra {
    display: none;
  }

  .chapter-block {
    margin: 0 32px;
    border-left: 3px solid var(--accent-color);
    padding-left: 12px;
    display: inline-block;
    height: 100%;
    vertical-align: top;
  }
  .chapter-tag {
    font-size: 0.7em;
    font-weight: bold;
    color: var(--accent-color);
    margin-bottom: 6px;
    letter-spacing: 0.08em;
  }
  .chapter-title {
    margin: 0;
    font-size: 1.25em;
    font-weight: var(--novel-chapter-classic-weight, 700);
    color: var(--text-color);
  }
  .chapter-title strong {
    font-weight: var(--novel-chapter-strong-weight, 800);
  }
  /* 竖排章节样式：典雅居中 */
  body[data-chapter-style="centered"] .chapter-block {
    margin: 0 36px;
    border-left: none;
    padding: 0 8px;
    text-align: center;
  }
  body[data-chapter-style="centered"] .chapter-tag {
    display: none;
  }
  body[data-chapter-style="centered"] .chapter-title {
    font-size: 1.24em;
    font-weight: var(--novel-chapter-soft-weight, 600);
    letter-spacing: 0.08em;
  }
  /* 竖排章节样式：极简留白 */
  body[data-chapter-style="minimal"] .chapter-block {
    margin: 0 30px;
    border-left: none;
    padding-left: 0;
  }
  body[data-chapter-style="minimal"] .chapter-tag {
    display: none;
  }
  body[data-chapter-style="minimal"] .chapter-title {
    font-size: 1.22em;
    font-weight: var(--novel-chapter-soft-weight, 600);
  }

  .page-divider {
    margin: 0 24px;
    padding: 0;
    display: inline-flex;
    /* 竖排下 flex 主轴就是上下方向 */
    flex-direction: row;
    justify-content: center;
    align-items: center;
    gap: 10px;
    height: 100%;
    vertical-align: middle;
  }
  /* 与横排同构：两条线夹住徽标，只是方向转成上下，徽标坐在线上把线断开 */
  .page-divider::before,
  .page-divider::after {
    content: "";
    flex: 1;
    width: 1px;
    background: var(--divider-color);
  }
  .page-badge {
    font-size: 0.75em;
    color: var(--secondary-text-color);
    padding: 8px 4px;
    writing-mode: vertical-rl;
    -webkit-writing-mode: vertical-rl;
    text-orientation: upright;
    -webkit-text-orientation: upright;
    letter-spacing: 0.08em;
    background: rgba(128, 128, 128, 0.08);
    border-radius: 10px;
  }

  .illust-block {
    margin: 0 20px;
    display: inline-flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    vertical-align: middle;
    height: 100%;
  }
  .novel-img {
    max-height: 72vh;
    max-width: 72vw;
    border-radius: 12px;
    object-fit: contain;
    box-shadow: 0 4px 18px rgba(0, 0, 0, 0.12);
  }
  /* 竖排下 flex 主轴是上下方向：row = 图片在上、题注在下（原先 column 会跑到图片左侧） */
  .pixiv-illust-card {
    display: flex;
    flex-direction: row;
    align-items: center;
    cursor: pointer;
  }
  .illust-caption {
    margin-top: 8px;
    font-size: 0.78em;
    writing-mode: horizontal-tb;
    -webkit-writing-mode: horizontal-tb;
    text-align: center;
    color: var(--accent-color);
  }
  .illust-author {
    color: var(--secondary-text-color);
  }
  .illust-placeholder {
    width: 200px;
    height: 160px;
    background: rgba(128, 128, 128, 0.08);
    border: 1px dashed var(--divider-color);
    border-radius: 12px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    writing-mode: horizontal-tb;
    -webkit-writing-mode: horizontal-tb;
  }
  .illust-spinner {
    width: 22px;
    height: 22px;
    border: 2px solid var(--divider-color);
    border-top-color: var(--accent-color);
    border-radius: 50%;
    animation: spin 0.8s linear infinite;
  }
  @keyframes spin {
    to { transform: rotate(360deg); }
  }
  .illust-hint {
    font-size: 0.75em;
    color: var(--secondary-text-color);
    writing-mode: horizontal-tb;
    -webkit-writing-mode: horizontal-tb;
  }

  .jump-btn {
    background: color-mix(in srgb, ${seriesNavTintCss} 8%, transparent);
    color: ${seriesNavTintCss};
    border: 1px solid ${seriesNavTintCss};
    border-radius: 8px;
    padding: 16px 8px;
    font-size: 0.88em;
    cursor: pointer;
    writing-mode: vertical-rl;
    -webkit-writing-mode: vertical-rl;
    text-orientation: upright;
    -webkit-text-orientation: upright;
    letter-spacing: 0.06em;
    line-height: 1.25;
  }
  .jump-symbol {
    width: 1.05em;
    height: 1.05em;
    object-fit: contain;
    vertical-align: middle;
    margin-bottom: 6px;
  }
  ruby rt {
    font-size: 0.55em;
    color: var(--secondary-text-color);
  }
  a {
    color: var(--accent-color);
    text-decoration: underline;
  }
  /* pixiv 行内样式：WebView 化之后才具备渲染能力（官方仅 b / i / emphasismark） */
  strong { font-weight: var(--novel-strong-weight, 600); }
  em { font-style: italic; }
  /* 竖排时着重号画在字右侧 */
  .novel-emphasis {
    -webkit-text-emphasis-position: over right;
    text-emphasis-position: over right;
  }
  a.novel-link { color: var(--accent-color); }

  .novel-footer-vertical {
    margin: 0 48px 0 24px;
    display: inline-flex;
    flex-direction: row-reverse;
    align-items: center;
    justify-content: center;
    height: 100%;
    vertical-align: top;
    gap: 36px;
  }
  .novel-end-divider-vertical {
    writing-mode: vertical-rl;
    -webkit-writing-mode: vertical-rl;
    text-orientation: upright;
    -webkit-text-orientation: upright;
    font-size: 0.95em;
    letter-spacing: 0.32em;
    color: var(--secondary-text-color);
    white-space: nowrap;
    padding: 0 10px;
    border-right: 1px dashed var(--divider-color);
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .series-nav-bar-vertical {
    writing-mode: horizontal-tb !important;
    -webkit-writing-mode: horizontal-tb !important;
    display: flex !important;
    flex-direction: column !important;
    align-items: center !important;
    justify-content: center !important;
    gap: 14px;
    height: 100%;
    max-height: 80vh;
  }
  .series-nav-circle-vertical {
    width: 44px;
    height: 44px;
    border-radius: 22px;
    background: var(--card-bg);
    border: 0.5px solid var(--card-border);
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--accent-color);
    cursor: pointer;
    -webkit-backdrop-filter: blur(25px) saturate(190%);
    backdrop-filter: blur(25px) saturate(190%);
    box-shadow: var(--glass-shadow);
    flex-shrink: 0;
    transition: opacity 0.15s ease;
  }
  .series-nav-circle-vertical.hidden {
    visibility: hidden;
    pointer-events: none;
  }
  .series-nav-center-vertical {
    writing-mode: horizontal-tb !important;
    -webkit-writing-mode: horizontal-tb !important;
    width: 44px;
    min-height: 150px;
    max-height: 380px;
    display: flex !important;
    flex-direction: column !important;
    align-items: center !important;
    justify-content: center !important;
    gap: 10px;
    padding: 16px 0;
    border-radius: 22px;
    background: var(--card-bg);
    border: 0.5px solid var(--card-border);
    color: var(--accent-color);
    cursor: pointer;
    -webkit-backdrop-filter: blur(25px) saturate(190%);
    backdrop-filter: blur(25px) saturate(190%);
    box-shadow: var(--glass-shadow);
    overflow: hidden;
  }
  .nav-series-symbol-vertical {
    width: 21px;
    height: 21px;
    object-fit: contain;
    flex-shrink: 0;
    margin-bottom: 5px;
  }
  .nav-series-title-vertical {
    writing-mode: vertical-rl;
    -webkit-writing-mode: vertical-rl;
    text-orientation: mixed;
    -webkit-text-orientation: mixed;
    font-size: 1.08em;
    font-weight: 600;
    line-height: 1.35;
    letter-spacing: 0.06em;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-height: 300px;
    display: inline-block;
  }
  .nav-arrow-symbol {
    width: 17px;
    height: 17px;
    object-fit: contain;
    flex-shrink: 0;
    vertical-align: middle;
  }
  .series-nav-circle-vertical .nav-arrow-symbol {
    width: 19px;
    height: 19px;
  }
  /* 文末章节翻页器：跟随自定义色调（未开启时回退到正文强调色） */
  .series-nav-circle,
  .series-nav-center,
  .series-nav-circle-vertical,
  .series-nav-center-vertical {
    color: ${seriesNavTintCss};
  }
${extraCss ?? ""}
</style>
</head>
<body${buildBodyDataAttrs(tp)}>
  <div id="ambient-bg-layer" class="ambient-bg-layer"></div>
  <div id="paper-bg-layer" class="paper-bg-layer"></div>
  <div id="paper-bg-overlay" class="paper-bg-overlay"></div>
  <div class="vertical-container">
    <div id="novel-top-anchor" class="novel-chunk" data-page="1" data-chunk-id="novel-top-anchor" style="width: 1px; height: 100%; display: inline-block; visibility: hidden;"></div>
    ${headerHtml !== undefined ? headerHtml : `<div class="vertical-title-section"><h1 class="vertical-header-title">${escapeHtml(title)}</h1></div>`}
    ${bodyParts.join("\n")}
    ${footerHtml}
    ${afterFooterHtml ?? ""}
  </div>

  <script>
    var targetChunkId = ${safeInitialChunk};
    var targetPage = ${safeInitialPage};
${buildSharedAmbientAndTypographyJs(true, hasCustomBgImage ? tp.customBgKey : "")}

    function handleOpenIllust(illustId) {
      if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.openIllust) {
        window.webkit.messageHandlers.openIllust.postMessage({ illustId: illustId });
      }
    }

    function handleJumpToPage(page) {
      if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.jumpToPage) {
        window.webkit.messageHandlers.jumpToPage.postMessage({ page: page });
      }
    }

    function handleSeriesNav(action, id) {
      if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.onSeriesNav) {
        window.webkit.messageHandlers.onSeriesNav.postMessage({ action: action, id: id });
      }
    }

    window.updateSeriesNav = function(nav) {
      if (!nav || !nav.seriesID) return;
      var container = document.querySelector(".series-nav-bar-vertical") || document.querySelector(".series-nav-bar");
      if (!container) return;
      var prevBtn = container.querySelector(".series-nav-prev");
      var nextBtn = container.querySelector(".series-nav-next");
      var titleSpan = container.querySelector(".nav-series-title-vertical") || container.querySelector(".nav-series-title");
      if (titleSpan) {
        var epText = nav.episodeNumber != null ? "（第" + nav.episodeNumber + "话）" : "";
        titleSpan.innerText = (nav.seriesTitle || "系列目录") + epText;
      }
      if (prevBtn) {
        if (nav.hasPrev && nav.prevID) {
          prevBtn.classList.remove("hidden");
          prevBtn.onclick = function() { handleSeriesNav("prev", nav.prevID); };
        } else {
          prevBtn.classList.add("hidden");
          prevBtn.onclick = null;
        }
      }
      if (nextBtn) {
        if (nav.hasNext && nav.nextID) {
          nextBtn.classList.remove("hidden");
          nextBtn.onclick = function() { handleSeriesNav("next", nav.nextID); };
        } else {
          nextBtn.classList.add("hidden");
          nextBtn.onclick = null;
        }
      }
    };

    function handleLinkClick(url) {
      if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.openLink) {
        window.webkit.messageHandlers.openLink.postMessage({ url: url });
      }
    }

    window.pendingImages = window.pendingImages || {};

    function applyImageToDom(chunkId, info) {
      if (!chunkId || !info || !info.dataUrl) return false;
      var container = document.getElementById(chunkId) || document.querySelector('[data-chunk-id="' + chunkId + '"]');
      if (!container) return false;

      if (info.illustId) {
        var captionHtml = '';
        if (info.title) {
          captionHtml = '<div class="illust-caption"><span class="illust-title">' + (info.title || '') + '</span>' + (info.author ? '<span class="illust-author"> · by ' + (info.author || '') + '</span>' : '') + '</div>';
        }
        container.innerHTML = '<div class="pixiv-illust-card" onclick="handleOpenIllust(' + info.illustId + ')">' +
          '<img class="novel-img" src="' + info.dataUrl + '" alt="' + (info.title || '插图') + '" />' +
          captionHtml +
          '</div>';
      } else {
        container.innerHTML = '<img class="novel-img" src="' + info.dataUrl + '" alt="正文插图" />';
      }
      // 插图要解码完高度才确定，落位一次，避免恢复 / 当前位置被推走
      var img = container.querySelector(".novel-img");
      if (img && !img.complete) img.addEventListener("load", alignToAnchor, { once: true });
      return true;
    }

    function flushPendingImages() {
      if (!window.pendingImages) return;
      var keys = Object.keys(window.pendingImages);
      var applied = 0;
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i];
        if (window.pendingImages[k]) {
          var success = applyImageToDom(k, window.pendingImages[k]);
          if (success) {
            applied++;
            delete window.pendingImages[k];
          }
        }
      }
      if (applied === 0) return;
      // 插图回填会改变文档高度，按锚点重新落位
      alignToAnchor();
    }

    window.updateNovelImage = function(chunkId, dataUrl, title, author, illustId) {
      var info = { dataUrl: dataUrl, title: title, author: author, illustId: illustId };
      // 节点还没渲染出来就挂起，等 readerReady 的 flushPendingImages 统一回填
      if (applyImageToDom(chunkId, info)) return;
      window.pendingImages[chunkId] = info;
    };

    function notifyReaderReady() {
      flushPendingImages();
      if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.readerReady) {
        window.webkit.messageHandlers.readerReady.postMessage({});
      }
    }

    function scrollToNovelStart() {
      var container = document.querySelector(".vertical-container");
      if (!container) return;
      // 布局未撑开时不要动，否则会被 clamp 到 0（可能是末尾）
      if (container.scrollWidth <= container.clientWidth + 1) return;
      // 取一个必然超出上限的值，让浏览器 clamp 到最右端（= 文首）
      container.scrollLeft = Math.max(container.scrollWidth, 1000000);
    }

    function resolveRestoreTarget() {
      if (targetChunkId && /^chunk-[0-9]+$/.test(targetChunkId)) return targetChunkId;
      if (typeof targetPage === "number" && targetPage > 1) return "page-" + targetPage;
      return null;
    }

    // ── 进度模型 ──
    // anchorId / anchorPage 是「当前读到哪」的唯一真源，两者取自同一个块。
    // 只有用户手势滚动结束（onScrollEnd）与显式跳转（__novelJump）会改写它们；
    // 程序定位、布局 clamp 一律不动，所以不需要抑制窗口或跳变白名单。
    var anchorId = resolveRestoreTarget();
    var anchorPage = typeof targetPage === "number" && targetPage > 0 ? targetPage : 1;

    function alignToAnchor() {
      if (!anchorId) {
        scrollToNovelStart();
        return;
      }
      var el = document.getElementById(anchorId);
      if (!el) {
        // 存档指向的块在新文档里不存在（换章 / 页数变少）：退回文首。
        // 不能静默 return，否则位置会停在原处，极端情况下就是文末。
        anchorId = null;
        anchorPage = 1;
        scrollToNovelStart();
        return;
      }
      try {
        el.scrollIntoView({ block: "start", inline: "start", behavior: "instant" });
      } catch (e) {
        el.scrollIntoView(true);
      }
    }
    window.__novelAlign = alignToAnchor;

    // 显式跳转 = 改写锚点 + 落位 + 把落位后的真实块立刻落账。
    // 少了最后一步，「跳页」之后进度会退化成只有 page（没有 chunk）。
    window.__novelJump = function(targetId) {
      if (!targetId || !document.getElementById(targetId)) return false;
      anchorId = targetId;
      alignToAnchor();
      commitAnchor(true);
      return true;
    };

    var scrollTarget = document.querySelector(".vertical-container") || window;

    var touched = false;
    var scrolledSinceTouch = false;

    scrollTarget.addEventListener("scroll", function() {
      if (touched) scrolledSinceTouch = true;
    }, { passive: true });

    document.addEventListener("touchstart", function() {
      touched = true;
      scrolledSinceTouch = false;
    }, { passive: true });

    document.addEventListener("touchend", function() {
      // 纯点击没带动滚动：立刻撤销触摸标记，免得随后的程序滚动被当成用户滚动
      if (!scrolledSinceTouch) touched = false;
    }, { passive: true });

    // scrollend 是「惯性真正停下」的原生信号；没有它的老 WebKit 退回滚动停表。
    // 全文只此一处时间常量。
    var scrollEndTimer = null;
    function onScrollEnd() {
      if (!touched) return;   // 程序定位 / 布局 clamp 触发的滚动：不写进度
      touched = false;
      commitAnchor();
    }
    if ("onscrollend" in window) {
      scrollTarget.addEventListener("scrollend", onScrollEnd);
      document.addEventListener("scrollend", onScrollEnd);
    } else {
      scrollTarget.addEventListener("scroll", function() {
        if (scrollEndTimer) clearTimeout(scrollEndTimer);
        scrollEndTimer = setTimeout(onScrollEnd, 200);
      }, { passive: true });
    }

    document.addEventListener("click", function(e) {
      var selection = window.getSelection();
      if (selection && selection.toString().trim().length > 0) return;
      var target = e.target;
      // 行内链接 / 外链卡片：data-href 是唯一真源（不用 javascript: 伪协议，避免被拦截）
      var linkEl = target.closest(".novel-link");
      if (linkEl) {
        var href = linkEl.getAttribute("data-href");
        if (href) handleLinkClick(href);
        return;
      }
      if (target.closest("button") || target.closest("a") || target.closest(".pixiv-illust-card")) {
        return;
      }
      if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.toggleControls) {
        window.webkit.messageHandlers.toggleControls.postMessage({});
      }
    });

    // 上次已经发给原生侧的 "chunk|page"，用来避免重复消息
    var sentKey = "";

    function flushProgress(force) {
      var chunk = anchorId || null;
      var page = anchorPage > 0 ? anchorPage : 1;
      var key = (chunk || "") + "|" + page;
      if (!force && key === sentKey) return;
      sentKey = key;
      if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.onProgressChange) {
        window.webkit.messageHandlers.onProgressChange.postMessage({
          page: page,
          chunkId: chunk
        });
      }
    }

    // 记录口径：只认正文文字块（chunk-N）。竖排自右向左，
    // 视口右边界处的块视为当前块；页码取该块的 data-page。
    function chunkAtViewportStart() {
      var nodes = document.querySelectorAll('[data-chunk-id^="chunk-"]');
      if (nodes.length === 0) return null;

      // 文首（scrollToNovelStart 那一端）；文末照旧算在进度里
      var container = document.querySelector(".vertical-container");
      if (container) {
        var maxScroll = Math.max(container.scrollWidth - container.clientWidth, 0);
        if (maxScroll > 0 && container.scrollLeft >= maxScroll - 8) return null;
      }

      var viewportRight = window.innerWidth;
      for (var i = 0; i < nodes.length; i++) {
        if (nodes[i].getBoundingClientRect().left < viewportRight - 2) return nodes[i];
      }
      // 回弹越过文末：按最后一块算
      return nodes[nodes.length - 1];
    }

    // 用户滚动结束（onScrollEnd）或显式跳转（__novelJump）后调用：
    // 把视口当前块写进锚点并上报，chunk 与 page 取自同一个块。
    function commitAnchor(force) {
      var current = chunkAtViewportStart();
      if (!current) {
        anchorId = null;
        anchorPage = 1;
        flushProgress(force);
        return;
      }
      var chunkId = current.getAttribute("data-chunk-id");
      if (!chunkId) return;
      var pageAttr = parseInt(current.getAttribute("data-page"), 10);
      anchorId = chunkId;
      anchorPage = isNaN(pageAttr) || pageAttr <= 0 ? 1 : pageAttr;
      flushProgress(force);
    }

    // 视口或文档尺寸一变（转场 / 分栏 / 安全区重算 / 插图回填），浏览器可能把
    // 滚动位置 clamp 到边界。这里只做一件事：按锚点重新落位；写进度与它无关。
    window.addEventListener("resize", alignToAnchor);
    // 转场 / 安全区重算只改文档高度，不会发 resize，但浏览器同样会把滚动位置
    // clamp 到边界。尺寸变化必然先于 clamp，而观察器在布局完成后才跑，正好补这一步。
    if (typeof ResizeObserver === "function") {
      new ResizeObserver(alignToAnchor).observe(document.body);
    }

    // 首次落位：文档结构就绪一次，字体度量稳定再一次（字体变了行高就变）。
    function startReader() {
      notifyReaderReady();
      alignToAnchor();
      if (document.fonts && document.fonts.ready) {
        document.fonts.ready.then(alignToAnchor).catch(function() {});
      }
    }
    if (document.readyState === "loading") {
      window.addEventListener("DOMContentLoaded", startReader);
    } else {
      startReader();
    }
    // 图片 / 字体到位后排版才最终稳定（竖排尤其明显），再落位一次；
    // 用户已经开读就不打扰。
    window.addEventListener("load", function() {
      if (!touched) alignToAnchor();
    });
  ${extraJs ?? ""}
  </script>
</body>
</html>`
}

/**
 * 统一排版调度引擎：根据 settings.layoutDirection 分发横向流式排版或竖向文库本直书排版
 */
export function buildImmersiveHtml(options: BuildHtmlOptions): string {
  if (options.settings.layoutDirection === "vertical") {
    return buildVerticalImmersiveHtml(options)
  }
  return buildHorizontalImmersiveHtml(options)
}

export function NovelImmersiveReaderView(props: NovelImmersiveReaderViewProps) {
  const {
    novelId,
    title,
    text,
    coverUrl,
    textEmbeddedImages,
    markerPage,
    currentPage: propCurrentPage = 1,
    initialChunkId,
    seriesID,
    seriesTitle,
    seriesPrev,
    seriesNext,
    episodeNumber,
    onClose,
    onToggleMarker,
    onJumpToPage,
    onNavigateNovel,
    onNavigateSeries,
  } = props

  // 自治章节状态机：允许在沉浸全屏阅读器内部直接换章连续阅读，绝不退出全屏
  const [activeNovelId, setActiveNovelId] = useState(novelId)
  const [activeTitle, setActiveTitle] = useState(title)
  const [activeText, setActiveText] = useState(text)
  const [activeCoverUrl, setActiveCoverUrl] = useState<string | null | undefined>(coverUrl)
  const [activeImages, setActiveImages] = useState<Record<string, TextEmbeddedImage> | undefined>(
    textEmbeddedImages
  )
  const [switchingEpisode, setSwitchingEpisode] = useState(false)
  const [switchHint, setSwitchHint] = useState<string | null>(null)

  const [settings, setSettings] = useState<NovelReaderSettings>(() => loadNovelReaderSettings())

  // 接入小说正文同款沉浸光感（启用纸面主题时彻底关闭环境光）
  const {
    ambientEnabled,
    ambientBackground,
    ambientPalette,
    ambientAlgorithm,
  } = useNovelExperimentalAmbientPalette(activeCoverUrl)
  const isDark = useEffectiveIsDark()
  const paperDisablesAmbient = isPaperThemeDisablingAmbient(settings)
  const paperBackdropHex = resolvePaperBackdropHex(settings)
  const paperColorScheme = resolvePaperThemeColorScheme(settings)
  const effectiveIsDark = paperColorScheme ? paperColorScheme === "dark" : isDark
  const ambientActive =
    !paperDisablesAmbient && ambientEnabled && (!!ambientBackground || !!ambientPalette)
  const ambientBgCss = generateAmbientBackgroundCss(ambientPalette, ambientAlgorithm, isDark)

  const [controlsVisible, setControlsVisible] = useState(true)
  const [showTypography, setShowTypography] = useState(false)
  const [currentPage, setCurrentPage] = useState(propCurrentPage)
  const [markerBusy, setMarkerBusy] = useState(false)
  const sentCustomBgKeyRef = useRef<string>("")

  // 当父组件 textEmbeddedImages 或 coverUrl 异步就绪时同步更新
  useEffect(() => {
    if (activeNovelId === novelId) {
      if (textEmbeddedImages) setActiveImages(textEmbeddedImages)
      if (coverUrl !== undefined) setActiveCoverUrl(coverUrl)
    }
  }, [novelId, textEmbeddedImages, coverUrl, activeNovelId])

  // 监听版式变更（字体、字号、行距、以及横竖排切换）
  useEffect(() => {
    return onNovelReaderSettingsChanged((updated) => {
      setSettings(updated)
    })
  }, [])

  // 直接复用小说正文页的话数导航 Hook，随 activeNovelId 自动异步补齐系列全集链表
  const nav = useSeriesEpisodeNav({
    workID: activeNovelId,
    seriesID,
    seriesTitleFallback: seriesTitle,
    kind: "novel",
    initialPrev: activeNovelId === novelId ? seriesPrev : null,
    initialNext: activeNovelId === novelId ? seriesNext : null,
    initialEpisodeNumber: activeNovelId === novelId ? episodeNumber : null,
  })

  const currentChunkIdRef = useRef<string | null>(initialChunkId ?? null)
  const novelIdRef = useRef(activeNovelId)
  novelIdRef.current = activeNovelId

  const controllerRef = useRef<any>(null)
  if (!controllerRef.current) {
    controllerRef.current = new WebViewController()
  }
  const controller = controllerRef.current

  // 分块解析
  const chunks = useMemo(() => {
    if (!activeText) return []
    return parseNovelToChunks(activeText, activeImages)
  }, [activeText, activeImages])

  const totalPages = useMemo(() => {
    return Math.max(1, groupChunksByPage(chunks).length)
  }, [chunks])

  // 目录条目：与详情页同口径——章节优先，只有 [newpage] 的多页小说按页兜底
  const tocItems = useMemo(() => {
    if (totalPages <= 1) return []
    const chapters = getNovelChapters(chunks)
    if (chapters.length > 0) {
      return chapters.map((chapter, index) => ({
        id: chapter.id,
        label: `${index + 1}. ${formatPixivRubyText(chapter.title)}`,
      }))
    }
    return Array.from({ length: totalPages }, (_, index) => ({
      id: `page-${index + 1}`,
      label: `第 ${index + 1} 页`,
    }))
  }, [chunks, totalPages])
  // Scripting 的 Menu 会把子项按「最后一项在最上面」渲染，翻转一次才是从小到大
  const tocMenuItems = useMemo(() => [...tocItems].reverse(), [tocItems])

  // 图片缓存
  const [imageCache, setImageCache] = useState<
    Record<string, { dataUrl: string; title?: string; author?: string; illustId?: number }>
  >({})
  const imageCacheRef = useRef(imageCache)
  imageCacheRef.current = imageCache

  // 环境光只更新当前已完成加载的文档；串行发送避免慢 JS 回包造成新旧配色倒序。
  const readerAliveRef = useRef(true)
  const htmlGenerationRef = useRef(0)
  const readyGenerationRef = useRef(0)
  // 本实例是否已经装载过一次：首次要排队等旧实例释放，之后换章 / 换方向直接换
  const hasLoadedRef = useRef(false)
  const ambientSnapshotRef = useRef({ bgCss: ambientBgCss, enabled: ambientActive })
  ambientSnapshotRef.current = { bgCss: ambientBgCss, enabled: ambientActive }
  const appliedAmbientRef = useRef<{
    generation: number
    bgCss: string
    enabled: boolean | undefined
  } | null>(null)
  const ambientUpdateTailRef = useRef<Promise<void>>(Promise.resolve())
  const syncAmbient = useCallback(() => {
    const generation = htmlGenerationRef.current
    ambientUpdateTailRef.current = ambientUpdateTailRef.current.then(async () => {
      if (!readerAliveRef.current || !generation ||
          generation !== htmlGenerationRef.current ||
          generation !== readyGenerationRef.current) return
      const ctrl = controllerRef.current
      if (!ctrl) return
      const snapshot = ambientSnapshotRef.current
      const applied = appliedAmbientRef.current
      if (applied?.generation === generation &&
          applied.bgCss === snapshot.bgCss && applied.enabled === snapshot.enabled) return
      const script = `if (window.updateAmbientBackground) { window.updateAmbientBackground(${JSON.stringify(snapshot.bgCss)}, ${JSON.stringify(snapshot.enabled)}); }`
      await ctrl.evaluateJavaScript(script)
      if (readerAliveRef.current && generation === htmlGenerationRef.current) {
        appliedAmbientRef.current = { generation, ...snapshot }
      }
    }).catch(() => {})
  }, [])

  // 页面就绪时向 WebKit 重放所有已有缓存插图，避免「图片先到、节点后到」的时序问题
  const replayLoadedImages = useCallback(() => {
    const ctrl = controllerRef.current
    if (!ctrl) return
    const currentCached = imageCacheRef.current
    const keys = Object.keys(currentCached)
    if (keys.length === 0) return
    for (const chunkId of keys) {
      const item = currentCached[chunkId]
      if (item?.dataUrl) {
        const script = `if (window.updateNovelImage) { window.updateNovelImage(${JSON.stringify(chunkId)}, ${JSON.stringify(item.dataUrl)}, ${JSON.stringify(item.title || "")}, ${JSON.stringify(item.author || "")}, ${item.illustId ?? "null"}); }`
        void ctrl.evaluateJavaScript(script).catch(() => {})
      }
    }
  }, [])
  const replayLoadedImagesRef = useRef(replayLoadedImages)
  replayLoadedImagesRef.current = replayLoadedImages

  // 关闭处理器：回传最终所在的 activeNovelId 与阅读位置
  const handleClose = useCallback(() => {
    triggerHaptic("light")
    onClose(currentChunkIdRef.current, currentPage, activeNovelId)
  }, [onClose, currentPage, activeNovelId])

  // 切换书签
  const handleToggleMarker = useCallback(async () => {
    if (markerBusy || !onToggleMarker) return
    triggerHaptic("medium")
    setMarkerBusy(true)
    try {
      await onToggleMarker()
    } finally {
      setMarkerBusy(false)
    }
  }, [markerBusy, onToggleMarker])

  // 跳页
  const handlePageChange = useCallback(
    (page: number) => {
      triggerHaptic("selection")
      setCurrentPage(page)
      onJumpToPage?.(page)
      const ctrl = controllerRef.current
      if (ctrl) {
        const targetId = `page-${page}`
        const script = `
          var el = document.getElementById(${JSON.stringify(targetId)}) || document.querySelector('[data-page="${page}"]');
          if (el) el.scrollIntoView({ inline: 'start', block: 'start', behavior: 'smooth' });
        `
        void ctrl.evaluateJavaScript(script).catch(() => {})
      }
    },
    [onJumpToPage]
  )

  // 目录跳转：章节 / 页码节点都在 WebView 内部，直接 scrollIntoView
  const handleTOCJump = useCallback(
    (targetId: string, page?: number) => {
      triggerHaptic("light")
      if (page && !isNaN(page) && page !== currentPage) {
        setCurrentPage(page)
      }
      const ctrl = controllerRef.current
      if (!ctrl) return
      const script = `
        var el = document.getElementById(${JSON.stringify(targetId)});
        if (el) el.scrollIntoView({ inline: 'start', block: 'start', behavior: 'smooth' });
      `
      void ctrl.evaluateJavaScript(script).catch(() => {})
    },
    [currentPage]
  )

  // 沉浸阅读器内部静默换章管线（不退出全屏，瞬时无缝切章）
  const handleSwitchEpisode = useCallback(
    async (targetNovelId: number, direction: "prev" | "next") => {
      if (targetNovelId === activeNovelId || switchingEpisode) return
      triggerHaptic("light")
      setSwitchingEpisode(true)
      setSwitchHint(direction === "next" ? "正在载入下一话..." : "正在载入上一话...")

      try {
        const cached = getCachedNovel(targetNovelId)
        const detailPromise = cached
          ? Promise.resolve(cached)
          : session.call((token) => novelDetail(targetNovelId, token))
        const viewerPromise = session.call((token) => novelViewerData(targetNovelId, token))

        const [detail, viewer] = await Promise.all([detailPromise, viewerPromise])

        if (detail) {
          cacheNovel(detail)
          recordNovelHistory({ ...detail, is_muted: false, visible: true } as any)
        }

        const newTitle = detail?.title || (direction === "next" ? "下一话" : "上一话")
        const newText = viewer?.text || ""
        const newCover = extractNovelCoverUrl(detail)
        const newImages =
          viewer?.textEmbeddedImages ??
          (detail as any)?.textEmbeddedImages ??
          (detail as any)?.text_embedded_images ??
          undefined

        // 读取该新章节的历史进度（默认从开头开始）
        const saved = getNovelProgress(targetNovelId)
        const targetChunk = saved?.chunkId ?? null
        const targetPage = saved?.page ?? 1

        setActiveNovelId(targetNovelId)
        setActiveTitle(newTitle)
        setActiveText(newText)
        setActiveCoverUrl(newCover)
        setActiveImages(newImages)
        setImageCache({})
        setCurrentPage(targetPage)
        currentChunkIdRef.current = targetChunk
        novelIdRef.current = targetNovelId

        // 视口平滑归位至开头
        const ctrl = controllerRef.current
        if (ctrl) {
          void ctrl
            .evaluateJavaScript(
              "if (typeof scrollToNovelStart === 'function') { scrollToNovelStart(); } else { window.scrollTo(0, 0); }"
            )
            .catch(() => {})
        }
        triggerHaptic("success")
      } catch {
        triggerHaptic("error")
        setSwitchHint("载入失败，请重试")
        setTimeout(() => setSwitchHint(null), 2000)
      } finally {
        setSwitchingEpisode(false)
        setSwitchHint(null)
      }
    },
    [activeNovelId, switchingEpisode]
  )

  // 退出沉浸全屏时 dispose，并登记到释放闸门：下次进入（或进详情页）的首帧装载
  // 会等这次释放结束，避免两份长文文档同时驻留导致白屏。
  useEffect(() => {
    return () => {
      readerAliveRef.current = false
      htmlGenerationRef.current += 1
      readyGenerationRef.current = 0
      const ctrl = controllerRef.current
      registerNovelWebViewRelease(async () => {
        try {
          await ctrl?.stopLoading?.()
        } catch {}
        try {
          ctrl?.dispose?.()
        } catch {}
        // 让出一轮微任务，别让 dispose 与下一份 loadHTML 挤在同一拍
        await Promise.resolve()
      })
    }
  }, [])

  // 保证 handler 闭包访问的均为最新引用
  const activeNovelIdRef = useRef(activeNovelId)
  activeNovelIdRef.current = activeNovelId
  const currentPageRef = useRef(currentPage)
  currentPageRef.current = currentPage
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const onNavigateSeriesRef = useRef(onNavigateSeries)
  onNavigateSeriesRef.current = onNavigateSeries
  const handlePageChangeRef = useRef(handlePageChange)
  handlePageChangeRef.current = handlePageChange
  const handleSwitchEpisodeRef = useRef(handleSwitchEpisode)
  handleSwitchEpisodeRef.current = handleSwitchEpisode

  // 仅在组件挂载时注册一次 scriptMessageHandlers，绝不重复注册也不随切章销毁
  const handlersRegisteredRef = useRef(false)
  useEffect(() => {
    const ctrl = controllerRef.current
    if (!ctrl || handlersRegisteredRef.current) return
    handlersRegisteredRef.current = true

    void ctrl.addScriptMessageHandler("onProgressChange", (data: any) => {
      if (!data) return
      const page = typeof data.page === "number" ? data.page : 1
      const chunkId = typeof data.chunkId === "string" ? data.chunkId : undefined
      currentChunkIdRef.current = chunkId ?? null
      if (page !== currentPageRef.current) {
        triggerHaptic("selection")
        setCurrentPage(page)
      }
      const id = activeNovelIdRef.current
      if (id) {
        recordNovelProgress(id, page, chunkId)
      }
    }).catch(() => {})

    void ctrl.addScriptMessageHandler("toggleControls", () => {
      setControlsVisible((prev) => !prev)
    }).catch(() => {})

    void ctrl.addScriptMessageHandler("readerReady", () => {
      // ready 可能来自被替代的旧文档，只请求补发，不据此放行新加载。
      syncAmbient()
      replayLoadedImagesRef.current()
    }).catch(() => {})

    void ctrl.addScriptMessageHandler("openIllust", (data: any) => {
      const illustId =
        typeof data?.illustId === "number" ? data.illustId : parseInt(data?.illustId, 10)
      if (illustId && !isNaN(illustId)) {
        requestPixivRoute(`illust:${illustId}`)
      }
    }).catch(() => {})

    void ctrl.addScriptMessageHandler("jumpToPage", (data: any) => {
      const page = typeof data?.page === "number" ? data.page : parseInt(data?.page, 10)
      if (page && !isNaN(page)) {
        handlePageChangeRef.current(page)
      }
    }).catch(() => {})

    void ctrl.addScriptMessageHandler("onSeriesNav", (data: any) => {
      const action = data?.action
      const id = typeof data?.id === "number" ? data.id : parseInt(data?.id, 10)
      if (!id || isNaN(id)) return
      if (action === "series") {
        onCloseRef.current(currentChunkIdRef.current, currentPageRef.current, activeNovelIdRef.current)
        if (onNavigateSeriesRef.current) {
          onNavigateSeriesRef.current(id)
        } else {
          requestPixivRoute(`novelSeries:${id}`)
        }
      } else if (action === "prev" || action === "next") {
        void handleSwitchEpisodeRef.current(id, action)
      }
    }).catch(() => {})

    void ctrl.addScriptMessageHandler("openLink", (data: any) => {
      const url = typeof data?.url === "string" ? data.url : ""
      if (!url) return
      if (url.startsWith("http://") || url.startsWith("https://")) {
        void presentExternalURL(url)
      } else {
        const target = routeForDescriptionLink(url) ?? url
        requestPixivRoute(target)
      }
    }).catch(() => {})
  }, [])

  // 仅在章节变更、文本分块变更、或横竖排方向切换时载入对应引擎的 HTML
  useEffect(() => {
    const generation = ++htmlGenerationRef.current
    readyGenerationRef.current = 0
    const ctrl = controllerRef.current
    if (!ctrl || chunks.length === 0) return

    const html = buildImmersiveHtml({
      chunks,
      settings,
      initialChunkId: currentChunkIdRef.current,
      initialPage: currentPage,
      title: activeTitle,
      seriesNav: nav,
      imageCache: imageCacheRef.current,
      ambientActive,
      ambientBgCss,
      seriesNavTint: appCustomTintHex(),
    })
    sentCustomBgKeyRef.current =
      settings.paperTheme === "custom_image" && settings.customBgFileName
        ? `${settings.customBgFileName}|${settings.customBgVersion}`
        : ""

    const load = () => {
      void (async () => {
        if (!readerAliveRef.current || generation !== htmlGenerationRef.current) return
        if (ctrl.isDisposed) return
        const loaded = await ctrl.loadHTML(html)
        // loadHTML 被替代/取消时返回 false；旧代次和卸载后的完成不能开闸。
        if (!loaded || !readerAliveRef.current || generation !== htmlGenerationRef.current) return
        readyGenerationRef.current = generation
        syncAmbient()
      })().catch(() => {})
    }

    // 首帧装载等上一个实例彻底释放；同实例内换章 / 换方向直接换
    if (hasLoadedRef.current) {
      load()
    } else {
      runAfterNovelWebViewRelease(load)
      hasLoadedRef.current = true
    }

    return () => {
      if (generation === htmlGenerationRef.current) {
        htmlGenerationRef.current += 1
        readyGenerationRef.current = 0
      }
    }
  }, [activeNovelId, chunks, activeTitle, settings.layoutDirection])

  // 当环境光色板异步就绪、换章或设置变更时，动态平滑热更新 WebKit 内部画布（0 重载、0 滚动跳变）
  useEffect(() => {
    syncAmbient()
  }, [ambientPalette, ambientAlgorithm, isDark, ambientActive])

  // 当系列导航数据异步就绪时，动态更新 HTML 中的系列翻页器状态
  useEffect(() => {
    const ctrl = controllerRef.current
    if (!ctrl || !seriesID || nav.loading) return
    const navPayload = {
      seriesID: nav.seriesID,
      seriesTitle: nav.seriesTitle,
      episodeNumber: nav.episodeNumber,
      hasPrev: nav.hasPrev,
      prevID: nav.prevID,
      hasNext: nav.hasNext,
      nextID: nav.nextID,
    }
    const script = `if (window.updateSeriesNav) { window.updateSeriesNav(${JSON.stringify(navPayload)}); }`
    void ctrl.evaluateJavaScript(script).catch(() => {})
  }, [nav])

  // 版式变更即时生效（字体、字号、字重、行高、段落、纸面主题与自定义背景图热更新）
  useEffect(() => {
    const ctrl = controllerRef.current
    if (!ctrl) return

    const desiredKey =
      settings.paperTheme === "custom_image" && settings.customBgFileName
        ? `${settings.customBgFileName}|${settings.customBgVersion}`
        : ""
    const needBgDataUrl = desiredKey !== sentCustomBgKeyRef.current
    const payload = buildTypographyPayload(settings, {
      includeCustomBgDataUrl: needBgDataUrl,
    })
    if (needBgDataUrl) {
      sentCustomBgKeyRef.current = desiredKey
    }

    const script = `if (window.applyTypography) { window.applyTypography(${JSON.stringify(payload)}); }`
    void ctrl.evaluateJavaScript(script).catch(() => {})
    syncAmbient()
  }, [settings, syncAmbient])

  // 异步加载正文插图
  useEffect(() => {
    let active = true

    for (const chunk of chunks) {
      if (chunk.type === "uploadedimage") {
        const url = resolveUploadedImageUrl(chunk, activeImages)
        if (!url || imageCacheRef.current[chunk.id]?.dataUrl) continue

        void (async () => {
          try {
            const path = await loadImage(url, -1000)
            if (!active || !path) return
            const dataUrl = getLocalImageDataUrl(path)
            if (!dataUrl) return
            setImageCache((prev) => ({ ...prev, [chunk.id]: { dataUrl } }))
            const ctrl = controllerRef.current
            if (ctrl) {
              const script = `if (window.updateNovelImage) { window.updateNovelImage(${JSON.stringify(chunk.id)}, ${JSON.stringify(dataUrl)}); }`
              void ctrl.evaluateJavaScript(script).catch(() => {})
            }
          } catch {}
        })()
      } else if (chunk.type === "pixivimage" && chunk.illustId) {
        const illustId = chunk.illustId
        if (imageCacheRef.current[chunk.id]?.dataUrl) continue

        void (async () => {
          try {
            const illust = await session.call((token) => illustrationDetail(illustId, token))
            if (!active || !illust) return
            const pageIdx = Math.max(0, (chunk.page || 1) - 1)
            const url = imageUrlOf(illust, pageIdx, "large")
            if (!url) return
            const path = await loadImage(url, -1000)
            if (!active || !path) return
            const dataUrl = getLocalImageDataUrl(path)
            if (!dataUrl) return
            const illustTitle = illust.title || `Pixiv 插画 #${illustId}`
            const author = illust.user?.name || ""
            setImageCache((prev) => ({
              ...prev,
              [chunk.id]: {
                dataUrl,
                title: illustTitle,
                author,
                illustId,
              },
            }))
            const ctrl = controllerRef.current
            if (ctrl) {
              const script = `if (window.updateNovelImage) { window.updateNovelImage(${JSON.stringify(chunk.id)}, ${JSON.stringify(dataUrl)}, ${JSON.stringify(illustTitle)}, ${JSON.stringify(author)}, ${illustId}); }`
              void ctrl.evaluateJavaScript(script).catch(() => {})
            }
          } catch {}
        })()
      }
    }

    return () => {
      active = false
    }
  }, [chunks, activeImages])

  const metrics = useLayoutMetrics()
  const topInset = Device.isiPad ? 24 : (metrics.isLandscape ? 16 : 60)
  const bottomInset = metrics.isLandscape ? 18 : (Device.screen.height > 800 ? 32 : 16)
  const horizontalInset = metrics.isLandscape ? 32 : 20

  return (
    <NavigationStack tint={appCustomTint()}>
      <ZStack
        frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
        background={(paperBackdropHex ?? "systemBackground") as Color}
        preferredColorScheme={effectiveIsDark ? "dark" : "light"}
        environments={{ colorScheme: effectiveIsDark ? "dark" : "light" }}
        navigationBarVisibility="hidden"
        statusBarHidden={!controlsVisible}
        toolbarVisibility={{
          visibility: controlsVisible ? "visible" : "hidden",
          bars: ["statusBar"],
        }}
        ignoresSafeArea={true}
      >
      {/* 0. 沉浸式环境光大画布（启用纸面主题时隐藏，改由纸面底色兜底） */}
      {paperDisablesAmbient ? (
        <Rectangle fill={(paperBackdropHex ?? "systemBackground") as Color} ignoresSafeArea={true} />
      ) : isVirtualNode(ambientBackground) ? (
        ambientBackground
      ) : (
        <Rectangle fill={ambientBackground ?? "clear"} ignoresSafeArea={true} />
      )}

      {/* 1. 核心 WebView 纯净渲染引擎（横竖双引擎无缝调度） */}
      <WebView controller={controller} frame={{ maxWidth: "infinity", maxHeight: "infinity" }} />

      {/* 2. 顶部自绘悬浮操作栏（完全替代系统 NavigationBar，彻底消除高度推挤震荡） */}
      <VStack
        frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "top" }}
        padding={{ top: topInset, horizontal: horizontalInset }}
        opacity={controlsVisible ? 1 : 0}
        animation={{ animation: Animation.smooth({ duration: 0.25 }), value: controlsVisible }}
        allowsHitTesting={controlsVisible}
      >
        <HStack alignment="center" frame={{ maxWidth: "infinity" }}>
          {/* 左上角：关闭按钮 */}
          <Button buttonStyle="plain" action={handleClose}>
            <ZStack
              alignment="center"
              frame={{ width: 44, height: 44 }}
              glassEffect={appInteractiveGlass("circle")}
              contentShape="circle"
              shadow={shadowFloat}
            >
              <Image
                systemName="xmark"
                font="body"
                fontWeight="medium"
                foregroundStyle="label"
              />
            </ZStack>
          </Button>

          <Spacer />

          {/* 右上角：版式设置按钮 */}
          <Button
            buttonStyle="plain"
            action={() => {
              triggerHaptic("light")
              setShowTypography(true)
            }}
          >
            <ZStack
              alignment="center"
              frame={{ width: 44, height: 44 }}
              glassEffect={appInteractiveGlass("circle")}
              contentShape="circle"
              shadow={shadowFloat}
            >
              <Image
                systemName="a.square"
                font="body"
                fontWeight="medium"
                foregroundStyle="label"
              />
            </ZStack>
          </Button>
        </HStack>
      </VStack>


      {/* 3. 底部悬浮双球：左下书签、右下目录（仅轻点切换显隐） */}
      <VStack frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "bottom" }}>
        <HStack
          alignment="center"
          frame={{ maxWidth: "infinity" }}
          padding={{ horizontal: horizontalInset, bottom: bottomInset }}
          opacity={controlsVisible ? 1 : 0}
          animation={{ animation: Animation.smooth({ duration: 0.25 }), value: controlsVisible }}
          allowsHitTesting={controlsVisible}
        >
          {onToggleMarker ? (
            <Button buttonStyle="plain" action={() => void handleToggleMarker()}>
              <ZStack
                alignment="center"
                frame={{ width: 46, height: 46 }}
                glassEffect={appInteractiveGlass("circle")}
                contentShape="circle"
                shadow={shadowFloat}
              >
                <Image
                  systemName={markerPage === currentPage ? "book.pages.fill" : "book.pages"}
                  font="headline"
                  fontWeight="semibold"
                  foregroundStyle={markerPage === currentPage ? "systemBlue" : "label"}
                />
              </ZStack>
            </Button>
          ) : (
            <VStack frame={{ width: 46, height: 46 }} />
          )}

          <Spacer />

          {tocItems.length > 0 ? (
            <Menu
              label={
                <ZStack
                  alignment="center"
                  frame={{ width: 46, height: 46 }}
                  glassEffect={appInteractiveGlass("circle")}
                  contentShape="circle"
                  shadow={shadowFloat}
                >
                  <Image
                    systemName="list.bullet"
                    font="headline"
                    fontWeight="semibold"
                    foregroundStyle="label"
                  />
                </ZStack>
              }
            >
              {tocMenuItems.map((item) => (
                <Button
                  key={item.id}
                  title={item.label}
                  action={() =>
                    handleTOCJump(
                      item.id,
                      item.id.startsWith("page-")
                        ? parseInt(item.id.slice(5), 10)
                        : undefined
                    )
                  }
                />
              ))}
            </Menu>
          ) : (
            <VStack frame={{ width: 46, height: 46 }} />
          )}
        </HStack>
      </VStack>

      {/* 4. 章节切换中精致毛玻璃胶囊提示 */}
      {switchingEpisode || switchHint ? (
        <VStack
          frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "center" }}
        >
          <HStack
            spacing={10}
            padding={{ horizontal: 20, vertical: 14 }}
            glassEffect={appGlass("capsule")}
            contentShape="capsule"
            alignment="center"
            shadow={shadowFloat}
          >
            {switchingEpisode ? (
              <ProgressView progressViewStyle="circular" controlSize="small" />
            ) : null}
            <Text font="subheadline" fontWeight="medium" foregroundStyle="label">
              {switchHint ?? "正在载入新章节..."}
            </Text>
          </HStack>
        </VStack>
      ) : null}

      {/* 5. 版式设置模态 sheet */}
      <VStack
        frame={{ width: 0, height: 0 }}
        sheet={{
          isPresented: showTypography,
          onChanged: setShowTypography,
          content: <NovelTypographySheet onClose={() => setShowTypography(false)} />,
        }}
      />

      {/* 6. 多任务隐私保护遮罩 */}
      <PrivacyShield />

      {/* 7. 灵动岛区域品牌玻璃胶囊（小说沉浸阅读时始终常驻） */}
      <DynamicIslandBrandCapsule />
    </ZStack>
  </NavigationStack>
)
}
