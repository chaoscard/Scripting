import {
  Button,
  Divider,
  Group,
  HStack,
  Image,
  ProgressView,
  Spacer,
  Text,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  VStack,
  WebView,
  type Color,
} from "scripting"
import { appGlass } from "./components/glass"
import { requestPixivRoute } from "../store/routeNavigation"
import { CachedImage, presentExternalURL, routeForDescriptionLink } from "./components"
import { useLayoutMetrics, useEffectiveIsDark } from "./Hooks"
import { session } from "../api/session"
import { illustrationDetail } from "../api/pixiv"
import { imageUrlOf, pageThumbUrlOf, cachedFilePath, loadImage } from "../image/imageLoader"
import { saveImageToPixivAlbum, withAlbumKeepAlive } from "../downloader/photoAlbum"
import { loadSettings, type AmbientAlgorithm } from "../store/settings"
import type { PixivIllustration, TextEmbeddedImage } from "../types"
import type { IllustAmbientPalette } from "../image/colorExtractor"
import { generateAmbientBackgroundCss } from "./ambient"
import {
  calculateLineSpacing,
  loadNovelReaderSettings,
  onNovelReaderSettingsChanged,
  resolveFontName,
  type NovelReaderSettings,
} from "../store/novelReaderSettings"
import { getNovelProgress, recordNovelProgress } from "../store/novelProgress"

export function escapeHtml(text: string): string {
  if (!text) return ""
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

/**
 * 将 Pixiv 小说注音 [[rb: 汉字 > 假名]] 转换为标准文本 汉字(假名)
 * 并忽略剥离 [b: 加粗文本]、［b: 加粗文本］等标记为纯文本
 */
export function formatPixivRubyText(rawText: string): string {
  if (!rawText) return ""
  let text = rawText
  if (text.includes("[[rb:")) {
    text = text.replace(
      /\[\[rb:\s*([^\r\n>]+?)\s*(?:>|&gt;)\s*([^\r\n\]]+?)\s*\]\]/g,
      (_, kanji: string, ruby: string) => `${kanji.trim()}(${ruby.trim()})`
    )
  }
  // 忽略并剥离 [b: ...]、［b: ...］、[[b: ...]]、［［b: ...］］（支持全角括号与冒号）
  text = text.replace(
    /(?:\[{1,2}|［{1,2})[bB]\s*[:：]\s*((?:\[\[rb:[^\r\n]+?\]\]|[^\]］\r\n])+?)(?:\]{1,2}|］{1,2})/g,
    "$1"
  )
  return text
}

/**
 * 将 Pixiv 小说注音与 jumpuri 链接转换为 HTML 标签，并忽略剥离 [b:...] 加粗标记
 */
export function formatPixivRubyToHtml(rawText: string): string {
  if (!rawText) return ""
  // 1. 处理 [[jumpuri: 标题 > url]]
  let textWithLinks = rawText
  if (textWithLinks.includes("[[jumpuri:")) {
    textWithLinks = textWithLinks.replace(
      /\[\[jumpuri:\s*([^\r\n>]+?)\s*(?:>|&gt;)\s*([^\r\n\]]+?)\s*\]\]/gi,
      (_, title: string, url: string) => {
        const safeUrl = url.trim()
        const safeTitle = title.trim()
        return `___JUMPURI___${encodeURIComponent(safeUrl)}___${encodeURIComponent(safeTitle)}___`
      }
    )
  }

  // 2. 忽略并剥离 [b: ...]、［b: ...］等加粗语法标记为纯文本（不渲染 strong）
  let processedText = textWithLinks.replace(
    /(?:\[{1,2}|［{1,2})[bB]\s*[:：]\s*((?:\[\[rb:[^\r\n]+?\]\]|[^\]］\r\n])+?)(?:\]{1,2}|］{1,2})/g,
    "$1"
  )

  // 3. 处理 [[rb: 汉字 > 假名]]
  const parts = processedText.split(/(\[\[rb:\s*[^>\r\n]+?\s*(?:>|&gt;)\s*[^\]\r\n]+?\s*\]\])/g)
  let html = parts
    .map((part) => {
      const match = part.match(/^\[\[rb:\s*([^>\r\n]+?)\s*(?:>|&gt;)\s*([^\]\r\n]+?)\s*\]\]$/)
      if (match) {
        return `<ruby>${escapeHtml(match[1].trim())}<rt>${escapeHtml(match[2].trim())}</rt></ruby>`
      }
      return escapeHtml(part)
    })
    .join("")

  // 4. 还原 jumpuri 链接
  html = html.replace(
    /___JUMPURI___([^_]+)___([^_]+)___/g,
    (_, encodedUrl: string, encodedTitle: string) => {
      const url = decodeURIComponent(encodedUrl)
      const title = decodeURIComponent(encodedTitle)
      return `<a href="javascript:handleLinkClick(${JSON.stringify(url)})">${escapeHtml(title)}</a>`
    }
  )

  return html
}

export type NovelChunkType =
  | "text"
  | "newpage"
  | "chapter"
  | "uploadedimage"
  | "pixivimage"
  | "jump"

export interface NovelChunkItem {
  type: NovelChunkType
  id: string
  text?: string
  page?: number
  chapter?: number
  title?: string
  imageId?: string
  info?: TextEmbeddedImage
  illustId?: number
}

interface NovelParserState {
  pageIndex: number
  chapterIndex: number
  currentBuffer: string[]
  currentBufferChars: number
  items: NovelChunkItem[]
}

function flushTextBuffer(state: NovelParserState): void {
  if (state.currentBuffer.length === 0) return
  const rawJoined = state.currentBuffer.join("\n")
  // 检查是否全为空白（包括全角/半角空格和换行）
  if (rawJoined.replace(/[\s\r\n\u3000]/g, "").length > 0) {
    // 保留每一行的行首缩进与空格，仅去除 chunk 头尾的多余换行
    const text = rawJoined.replace(/^(?:[\r\n]+)/, "").replace(/(?:[\r\n]+)$/, "")
    if (text.length > 0) {
      state.items.push({
        type: "text",
        id: `chunk-${state.items.length}`,
        text,
      })
    }
  }
  state.currentBuffer = []
  state.currentBufferChars = 0
}

// ---- 行内标记扫描 ----
// 对齐 pixiv 官方 pixiv-novel-parser（PEG.js）的 grammar：
//   novel = (tag / text)*
//   tag   = tagNewpage / tagChapter / tagPixivimage / tagJump ...
// 标记之间没有先后约束，可以相邻（[newpage][chapter:…]），也可以嵌在正文中间
// （甲[newpage]乙）。因此不再按「整行 / 行首」判定，改为逐字符扫描最近的一个标记。

type NovelTagMatch =
  | { kind: "newpage"; start: number; end: number }
  | { kind: "chapter"; start: number; end: number; title: string }
  | { kind: "jump"; start: number; end: number; page: number }
  | { kind: "uploadedimage"; start: number; end: number; imageId: string }
  | {
      kind: "pixivimage"
      start: number
      end: number
      illustId: number
      page: number | undefined
    }

function isNovelOpenBracket(ch: string): boolean {
  return ch === "[" || ch === "［"
}

function isNovelCloseBracket(ch: string): boolean {
  return ch === "]" || ch === "］"
}

// 从标题起点找配对的结束括号，支持 [[rb:…]] 与 [b:…] 这类嵌套；找不到返回 -1。
// 官方 grammar 里章标题是 `[chapter:` + inlineTokens + `]`，标题本身不允许裸括号，
// 这里按括号配对取，能同时兼容 ruby 嵌套与「标题后紧跟正文」两种写法。
function findChapterTitleEnd(line: string, from: number): number {
  let depth = 0
  for (let i = from; i < line.length; i++) {
    const ch = line[i]
    if (isNovelOpenBracket(ch)) {
      depth += 1
    } else if (isNovelCloseBracket(ch)) {
      if (depth === 0) return i
      depth -= 1
    }
  }
  return -1
}

// 尝试以 start 处的 '[' 作为一个标记的起点
function matchNovelTagAt(line: string, start: number): NovelTagMatch | null {
  const rest = line.slice(start)

  let m = rest.match(/^\[newpage\]/i)
  if (m) {
    return { kind: "newpage", start, end: start + m[0].length }
  }

  m = rest.match(/^(?:\[|［)chapter\s*[:：]/i)
  if (m) {
    const titleStart = start + m[0].length
    const titleEnd = findChapterTitleEnd(line, titleStart)
    if (titleEnd >= 0) {
      const title = line.slice(titleStart, titleEnd).trim()
      // 空标题不是合法章节标记（官方 grammar 要求标题至少有一个 inline token），按普通文本处理
      if (title) {
        return { kind: "chapter", start, end: titleEnd + 1, title }
      }
    }
    return null
  }

  m = rest.match(/^\[jump\s*[:：]\s*(\d+)\s*\]/i)
  if (m) {
    return {
      kind: "jump",
      start,
      end: start + m[0].length,
      page: parseInt(m[1], 10),
    }
  }

  m = rest.match(/^\[uploadedimage\s*[:：]\s*([^\s\]]+)\s*\]/i)
  if (m) {
    return {
      kind: "uploadedimage",
      start,
      end: start + m[0].length,
      imageId: m[1].trim(),
    }
  }

  m = rest.match(/^\[pixivimage\s*[:：]\s*(\d+)(?:-(\d+))?\s*\]/i)
  if (m) {
    return {
      kind: "pixivimage",
      start,
      end: start + m[0].length,
      illustId: parseInt(m[1], 10),
      page: m[2] ? parseInt(m[2], 10) : undefined,
    }
  }

  return null
}

// 找 from 之后最先出现的标记
function findNextNovelTag(line: string, from: number): NovelTagMatch | null {
  for (let i = from; i < line.length; i++) {
    if (!isNovelOpenBracket(line[i])) continue
    const tag = matchNovelTagAt(line, i)
    if (tag) return tag
  }
  return null
}

// 把已确认的标记写入 items（文字在此之前已 flush）
function pushNovelTag(
  tag: NovelTagMatch,
  state: NovelParserState,
  textEmbeddedImages?: Record<string, TextEmbeddedImage>
): void {
  if (tag.kind === "newpage") {
    state.pageIndex += 1
    state.items.push({
      type: "newpage",
      id: `page-${state.pageIndex}`,
      page: state.pageIndex,
    })
    return
  }

  if (tag.kind === "chapter") {
    state.chapterIndex += 1
    // 剥离章节名内部可能嵌套的 [b:...]、［b:...］、[[b:...]]
    const cleanTitle = tag.title
      .replace(
        /^(?:\[{1,2}|［{1,2})[bB]\s*[:：]\s*([\s\S]+?)(?:\]{1,2}|］{1,2})$/,
        "$1"
      )
      .trim()
    state.items.push({
      type: "chapter",
      id: `chapter-${state.chapterIndex}`,
      title: cleanTitle,
    })
    return
  }

  if (tag.kind === "jump") {
    state.items.push({
      type: "jump",
      id: `jump-${tag.page}-${state.items.length}`,
      page: tag.page,
    })
    return
  }

  if (tag.kind === "uploadedimage") {
    const imageId = tag.imageId
    const info = textEmbeddedImages
      ? textEmbeddedImages[imageId] ||
        (textEmbeddedImages as any)[Number(imageId)] ||
        Object.values(textEmbeddedImages).find(
          (img: any) => img?.novelImageId === imageId || img?.id === imageId
        )
      : undefined
    state.items.push({
      type: "uploadedimage",
      id: `up-${imageId}-${state.items.length}`,
      imageId,
      info,
    })
    return
  }

  state.items.push({
    type: "pixivimage",
    id: `px-${tag.illustId}-${tag.page || 0}-${state.items.length}`,
    illustId: tag.illustId,
    page: tag.page,
  })
}

function processLineIntoNovelItems(
  rawLine: string,
  state: NovelParserState,
  textEmbeddedImages?: Record<string, TextEmbeddedImage>
): void {
  let cursor = 0

  while (cursor < rawLine.length) {
    const tag = findNextNovelTag(rawLine, cursor)
    if (!tag) break

    const before = rawLine.slice(cursor, tag.start)
    if (before) {
      state.currentBuffer.push(before)
      state.currentBufferChars += before.length
    }
    flushTextBuffer(state)
    pushNovelTag(tag, state, textEmbeddedImages)
    cursor = tag.end
  }

  // 普通文本：保留原始缩进和空格
  const remaining = rawLine.slice(cursor)
  if (remaining) {
    state.currentBuffer.push(remaining)
    state.currentBufferChars += remaining.length + 1
  }

  // 长段落自动分块，保持 0ms 滚动与精确定位
  if (state.currentBufferChars > 1500) {
    flushTextBuffer(state)
  }
}

export function parseNovelToChunks(
  rawText: string,
  textEmbeddedImages?: Record<string, TextEmbeddedImage>
): NovelChunkItem[] {
  if (!rawText) return []
  const lines = rawText.split(/\r?\n/)
  const state: NovelParserState = {
    pageIndex: 1,
    chapterIndex: 0,
    currentBuffer: [],
    currentBufferChars: 0,
    items: [],
  }

  for (let i = 0; i < lines.length; i++) {
    processLineIntoNovelItems(lines[i], state, textEmbeddedImages)
  }

  if (state.currentBuffer.length > 0) {
    flushTextBuffer(state)
  }

  // 多页小说补上第 1 页标记：解析器的 pageIndex 从 1 起步，只有 [newpage] 才产出
  // newpage 节点，导致第一页没有任何页码指示。插入发生在所有 chunk id 生成之后，
  // 不会改动既有 chunk-N 编号（历史阅读进度与书签仍可定位）；单页小说不插。
  if (state.items.some((item) => item.type === "newpage")) {
    state.items.unshift({ type: "newpage", id: "page-1", page: 1 })
  }

  return state.items
}

export interface NovelPageBlock {
  page: number
  items: NovelChunkItem[]
}

export function groupChunksByPage(chunks: NovelChunkItem[]): NovelPageBlock[] {
  if (chunks.length === 0) return []
  const pages: NovelPageBlock[] = []
  let currentBlock: NovelPageBlock | null = null

  for (const chunk of chunks) {
    if (chunk.type === "newpage") {
      // 首项就是 newpage 时（多页小说补出的 page-1），不能再预推一个空块，
      // 否则页数会凭空 +1。
      currentBlock = { page: chunk.page ?? 1, items: [chunk] }
      pages.push(currentBlock)
    } else {
      if (!currentBlock) {
        currentBlock = { page: 1, items: [] }
        pages.push(currentBlock)
      }
      currentBlock.items.push(chunk)
    }
  }

  return pages
}

/**
 * 目次条目：来自正文里的 [chapter:…] 节点。
 * 标题在解析阶段已剥离过 [b:…]，渲染时仍要再过一遍 formatPixivRubyText。
 */
export interface NovelChapterEntry {
  id: string
  title: string
}

export function getNovelChapters(items: NovelChunkItem[]): NovelChapterEntry[] {
  const chapters: NovelChapterEntry[] = []
  for (const item of items) {
    if (item.type === "chapter" && item.title) {
      chapters.push({ id: item.id, title: item.title })
    }
  }
  return chapters
}

function getLocalImageDataUrl(filePath: string): string | null {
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

function getUploadedImageUrl(info?: TextEmbeddedImage): string | null {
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

/**
 * 文本段落渲染（纯原生 Text 渲染，整页一体化滚动，支持精确划词与复制）
 */
function NovelChunkTextView(props: {
  text: string
  settings: NovelReaderSettings
}) {
  const { text, settings } = props

  const fontName = resolveFontName(settings.fontId, settings.customFontPostscriptName)
  const lineSpacing = calculateLineSpacing(settings.fontSize, settings.lineSpacingLevel)

  const resolvedFont = useMemo(() => {
    if (fontName) {
      return { name: fontName, size: settings.fontSize }
    }
    return settings.fontSize
  }, [fontName, settings.fontSize])

  const plainFormattedText = useMemo(() => formatPixivRubyText(text), [text])

  return (
    <Text
      font={resolvedFont}
      fontWeight={settings.fontWeight}
      lineSpacing={lineSpacing}
      multilineTextAlignment="leading"
      textSelection={true}
      padding={{ horizontal: 16, vertical: 3 }}
      frame={{ maxWidth: "infinity", alignment: "leading" }}
    >
      {plainFormattedText}
    </Text>
  )
}

/**
 * 正文插图卡片（带长按保存与清晰图预览）
 */
function NovelUploadedImageItemView(props: {
  imageId: string
  imageInfo?: TextEmbeddedImage
}) {
  const { imageId, imageInfo } = props
  const url = getUploadedImageUrl(imageInfo)

  const handleSaveToAlbum = useCallback(async () => {
    if (!url) return
    await withAlbumKeepAlive(async () => {
      const path = await loadImage(url, -1000)
      if (!path) return
      const success = await saveImageToPixivAlbum(path)
      if (success) {
        const albumName = loadSettings().downloadPhotoAlbumName || "Pix-Scripting"
        void Dialog.alert({ title: "已保存", message: `插图已成功保存至专属相簿「${albumName}」` })
      }
    })
  }, [url])

  if (!url) {
    return (
      <HStack
        spacing={8}
        padding={{ horizontal: 16, vertical: 10 }}
        alignment="center"
        frame={{ maxWidth: "infinity" }}
      >
        <HStack
          spacing={8}
          padding={{ horizontal: 14, vertical: 10 }}
          glassEffect={appGlass({ type: "rect", cornerRadius: 10 })}
          alignment="center"
        >
          <Image systemName="photo" foregroundStyle="secondaryLabel" />
          <Text font="footnote" foregroundStyle="secondaryLabel">
            正文插图 #{imageId}
          </Text>
        </HStack>
      </HStack>
    )
  }

  return (
    <VStack
      spacing={8}
      alignment="center"
      padding={{ horizontal: 16, vertical: 10 }}
      frame={{ maxWidth: "infinity" }}
    >
      <VStack
        glassEffect={appGlass({ type: "rect", cornerRadius: 14 })}
        clipped={true}
        contextMenu={{
          menuItems: (
            <Button
              title="保存插图至相簿"
              systemImage="square.and.arrow.down"
              action={handleSaveToAlbum}
            />
          ),
        }}
      >
        <CachedImage
          url={url}
          priority={-1000}
          useIntrinsicAspectRatio={true}
          contentMode="fit"
          cornerRadius={14}
        />
      </VStack>
    </VStack>
  )
}

/**
 * 正文引用的 Pixiv 插画卡片（带系统级长按菜单与跳转）
 */
function NovelPixivImageItemView(props: {
  illustId: number
  page?: number
}) {
  const { illustId, page = 0 } = props
  const [illust, setIllust] = useState<PixivIllustration | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    session
      .call((token) => illustrationDetail(illustId, token))
      .then((detail: PixivIllustration) => {
        if (active) {
          setIllust(detail)
          setLoading(false)
        }
      })
      .catch(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [illustId])

  if (loading) {
    return (
      <HStack
        spacing={8}
        padding={{ horizontal: 16, vertical: 10 }}
        alignment="center"
        frame={{ maxWidth: "infinity" }}
      >
        <HStack
          spacing={8}
          padding={{ horizontal: 14, vertical: 10 }}
          glassEffect={appGlass({ type: "rect", cornerRadius: 10 })}
          alignment="center"
        >
          <ProgressView progressViewStyle="circular" controlSize="small" />
          <Text font="footnote" foregroundStyle="secondaryLabel">
            正在载入 Pixiv 插画 #{illustId}...
          </Text>
        </HStack>
      </HStack>
    )
  }

  if (!illust) {
    return (
      <HStack padding={{ horizontal: 16, vertical: 6 }} frame={{ maxWidth: "infinity" }}>
        <Button
          action={() => requestPixivRoute(`illust:${illustId}`)}
          buttonStyle="plain"
          frame={{ maxWidth: "infinity" }}
        >
          <HStack
            spacing={8}
            padding={{ horizontal: 14, vertical: 10 }}
            glassEffect={appGlass({ type: "rect", cornerRadius: 10 })}
            frame={{ maxWidth: "infinity" }}
            alignment="center"
          >
            <Image systemName="photo" foregroundStyle="systemBlue" />
            <Text font="subheadline" foregroundStyle="systemBlue">
              Pixiv 插画 #{illustId}
            </Text>
            <Spacer />
            <Image systemName="chevron.right" font="footnote" foregroundStyle="secondaryLabel" />
          </HStack>
        </Button>
      </HStack>
    )
  }

  const pageIdx = Math.max(0, (page || 1) - 1)
  const highResUrl = imageUrlOf(illust, pageIdx, "large")
  const previewUrl = pageThumbUrlOf(illust, pageIdx)
  const pageAspect =
    illust.width && illust.height ? illust.width / illust.height : undefined

  return (
    <VStack
      spacing={8}
      alignment="center"
      padding={{ horizontal: 16, vertical: 10 }}
      frame={{ maxWidth: "infinity" }}
    >
      <Button
        action={() => requestPixivRoute(`illust:${illustId}`)}
        buttonStyle="plain"
        frame={{ maxWidth: "infinity" }}
        contextMenu={
          highResUrl
            ? {
                menuItems: (
                  <Group>
                    <Button
                      title="查看插画详情"
                      systemImage="arrow.up.right.square"
                      action={() => requestPixivRoute(`illust:${illustId}`)}
                    />
                    <Button
                      title="保存插画至相簿"
                      systemImage="square.and.arrow.down"
                      action={async () => {
                        await withAlbumKeepAlive(async () => {
                          const path = await loadImage(highResUrl, -1000)
                          if (path) {
                            const success = await saveImageToPixivAlbum(path)
                            if (success) {
                              const albumName = loadSettings().downloadPhotoAlbumName || "Pix-Scripting"
                              void Dialog.alert({
                                title: "已保存",
                                message: `插画原图已成功保存至专属相簿「${albumName}」`,
                              })
                            }
                          }
                        })
                      }}
                    />
                  </Group>
                ),
              }
            : undefined
        }
      >
        <VStack
          alignment="center"
          spacing={8}
          padding={{ horizontal: 12, vertical: 12 }}
          glassEffect={appGlass({ type: "rect", cornerRadius: 14 })}
          frame={{ maxWidth: "infinity" }}
        >
          {previewUrl || highResUrl ? (
            <CachedImage
              url={highResUrl || previewUrl}
              previewUrl={previewUrl ?? undefined}
              priority={-1000}
              aspectRatioValue={pageAspect}
              useIntrinsicAspectRatio={true}
              contentMode="fit"
              cornerRadius={10}
            />
          ) : null}

          <HStack spacing={6} alignment="center">
            <Text font="caption" fontWeight="semibold" foregroundStyle="systemBlue" lineLimit={1}>
              {illust.title}
            </Text>
            {illust.user?.name ? (
              <Text font="caption" foregroundStyle="secondaryLabel" lineLimit={1}>
                · by {illust.user.name}
              </Text>
            ) : null}
            <Image systemName="chevron.right" font="caption2" foregroundStyle="secondaryLabel" />
          </HStack>
        </VStack>
      </Button>
    </VStack>
  )
}

function NovelChunkRenderer(props: {
  item: NovelChunkItem
  markerPage?: number | null
  settings: NovelReaderSettings
  onJumpToPage?: (page: number) => void
}) {
  const { item, markerPage, settings, onJumpToPage } = props

  if (item.type === "text" && item.text) {
    return <NovelChunkTextView text={item.text} settings={settings} />
  }

  if (item.type === "chapter") {
    return (
      <VStack
        spacing={2}
        alignment="leading"
        padding={{ horizontal: 16, top: 16, bottom: 6 }}
        frame={{ maxWidth: "infinity" }}
      >
        <HStack spacing={6} alignment="center">
          <Text font="caption" fontWeight="bold" foregroundStyle="systemBlue">
            CHAPTER
          </Text>
        </HStack>
        <Text
          font="title3"
          fontWeight="bold"
          frame={{ maxWidth: "infinity", alignment: "leading" }}
        >
          {formatPixivRubyText(item.title ?? "")}
        </Text>
        <Divider />
      </VStack>
    )
  }

  if (item.type === "newpage") {
    const isBookmark = markerPage === item.page
    return (
      <HStack
        spacing={12}
        padding={{ horizontal: 16, vertical: 14 }}
        alignment="center"
        frame={{ maxWidth: "infinity" }}
      >
        <VStack frame={{ maxWidth: "infinity" }}>
          <Divider />
        </VStack>
        <HStack spacing={4} alignment="center">
          <Image
            systemName={isBookmark ? "book.pages.fill" : "doc.text"}
            font="footnote"
            foregroundStyle={isBookmark ? "systemBlue" : "secondaryLabel"}
          />
          <Text
            font="footnote"
            fontWeight={isBookmark ? "bold" : "regular"}
            foregroundStyle={isBookmark ? "systemBlue" : "secondaryLabel"}
          >
            第 {item.page} 页{isBookmark ? "（书签）" : ""}
          </Text>
        </HStack>
        <VStack frame={{ maxWidth: "infinity" }}>
          <Divider />
        </VStack>
      </HStack>
    )
  }

  if (item.type === "jump" && item.page) {
    return (
      <HStack
        spacing={8}
        padding={{ horizontal: 16, vertical: 4 }}
        frame={{ maxWidth: "infinity" }}
      >
        <Button
          action={() => onJumpToPage?.(item.page ?? 1)}
          buttonStyle="plain"
          frame={{ maxWidth: "infinity" }}
        >
          <HStack
            spacing={6}
            padding={{ horizontal: 10, vertical: 6 }}
            glassEffect={appGlass({ type: "rect", cornerRadius: 8 })}
          >
            <Text font="subheadline" foregroundStyle="systemBlue">
              📄 跳转至第 {item.page} 页
            </Text>
            <Image systemName="chevron.right" font="caption2" foregroundStyle="systemBlue" />
          </HStack>
        </Button>
      </HStack>
    )
  }

  if (item.type === "uploadedimage" && item.imageId) {
    return <NovelUploadedImageItemView imageId={item.imageId} imageInfo={item.info} />
  }

  if (item.type === "pixivimage" && item.illustId) {
    return <NovelPixivImageItemView illustId={item.illustId} page={item.page} />
  }

  return null
}

/**
 * 竖向文库本文本排版 HTML 生成器
 */
export function buildVerticalHtml(
  chunks: NovelChunkItem[],
  settings: NovelReaderSettings,
  targetChunkId?: string | null,
  targetPage?: number | null,
  imageCache?: Record<
    string,
    { dataUrl: string; title?: string; author?: string; illustId?: number }
  >,
  ambientActive?: boolean,
  ambientBgCss?: string
): string {
  let fontFamily = "-apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif"
  if (settings.fontId === "songti") {
    fontFamily = "ui-serif, 'Songti SC', 'Source Han Serif SC', serif"
  } else if (settings.fontId === "kaiti") {
    fontFamily = "'Kaiti SC', 'STKaiti', serif"
  } else if (settings.fontId === "yuanti") {
    fontFamily = "'Yuanti SC', 'STYuan', sans-serif"
  } else if (settings.fontId === "hiragino_mincho") {
    fontFamily = "'Hiragino Mincho ProN', 'HiraMinProN-W3', serif"
  } else if (settings.fontId === "hiragino_maru") {
    fontFamily = "'Hiragino Maru Gothic ProN', 'HiraMaruProN-W4', sans-serif"
  } else if (settings.fontId === "hiragino_sans") {
    fontFamily = "'Hiragino Sans', 'Hiragino Kaku Gothic ProN', sans-serif"
  } else {
    const fontName = resolveFontName(settings.fontId, settings.customFontPostscriptName)
    if (fontName) {
      fontFamily = `"${fontName}", -apple-system, BlinkMacSystemFont, sans-serif`
    }
  }

  const weightMap: Record<string, string> = {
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
  const fontWeight = weightMap[settings.fontWeight] || "400"
  const lineSpacing = calculateLineSpacing(settings.fontSize, settings.lineSpacingLevel)
  const lineHeight = ((settings.fontSize + lineSpacing) / settings.fontSize).toFixed(2)

  const themeCssVars = `
  :root {
    color-scheme: light dark;
    --bg-color: transparent;
    --text-color: #1C1C1E;
    --secondary-text-color: #8E8E93;
    --divider-color: rgba(128, 128, 128, 0.2);
    --accent-color: #007AFF;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg-color: transparent;
      --text-color: #F2F2F7;
      --secondary-text-color: #98989D;
      --divider-color: rgba(255, 255, 255, 0.15);
      --accent-color: #0A84FF;
    }
  }`

  const bodyHtmlParts: string[] = []
  let currentPage = 1

  for (const chunk of chunks) {
    if (chunk.type === "newpage") {
      currentPage = chunk.page ?? 1
      bodyHtmlParts.push(
        `<div id="${chunk.id}" class="page-divider" data-page="${chunk.page ?? 1}" data-chunk-id="${chunk.id}"><span class="page-badge">第 ${chunk.page ?? 1} 页</span></div>`
      )
    } else if (chunk.type === "chapter") {
      bodyHtmlParts.push(
        `<div id="${chunk.id}" class="chapter-block" data-page="${currentPage}" data-chunk-id="${chunk.id}"><div class="chapter-tag">CHAPTER</div><h2 class="chapter-title">${formatPixivRubyToHtml(chunk.title ?? "")}</h2></div>`
      )
    } else if (chunk.type === "uploadedimage") {
      const cached = imageCache?.[chunk.id]
      if (cached?.dataUrl) {
        bodyHtmlParts.push(
          `<div id="${chunk.id}" class="illust-block" data-page="${currentPage}" data-chunk-id="${chunk.id}"><img class="novel-img" src="${cached.dataUrl}" alt="插图" /></div>`
        )
      } else {
        bodyHtmlParts.push(
          `<div id="${chunk.id}" class="illust-block" data-page="${currentPage}" data-chunk-id="${chunk.id}"><div class="illust-placeholder" data-chunk-id="${chunk.id}"><div class="illust-spinner"></div><span class="illust-hint">正文插图 #${escapeHtml(chunk.imageId ?? "")}</span></div></div>`
        )
      }
    } else if (chunk.type === "pixivimage") {
      const cached = imageCache?.[chunk.id]
      if (cached?.dataUrl) {
        bodyHtmlParts.push(
          `<div id="${chunk.id}" class="illust-block" data-page="${currentPage}" data-chunk-id="${chunk.id}"><div class="pixiv-illust-card" onclick="handleOpenIllust(${chunk.illustId})"><img class="novel-img" src="${cached.dataUrl}" alt="${escapeHtml(cached.title || 'Pixiv 插画')}" />${cached.title ? `<div class="illust-caption"><span class="illust-title">${escapeHtml(cached.title)}</span>${cached.author ? `<span class="illust-author"> · by ${escapeHtml(cached.author)}</span>` : ''}</div>` : ''}</div></div>`
        )
      } else {
        bodyHtmlParts.push(
          `<div id="${chunk.id}" class="illust-block" data-page="${currentPage}" data-chunk-id="${chunk.id}"><div class="illust-placeholder" onclick="handleOpenIllust(${chunk.illustId})" data-chunk-id="${chunk.id}"><div class="illust-spinner"></div><span class="illust-hint">Pixiv 插画 #${chunk.illustId}</span></div></div>`
        )
      }
    } else if (chunk.type === "jump") {
      bodyHtmlParts.push(
        `<div id="${chunk.id}" class="page-divider" data-page="${currentPage}" data-chunk-id="${chunk.id}"><button class="jump-btn" onclick="handleJumpToPage(${chunk.page ?? 1})">📄 跳转至第 ${chunk.page ?? 1} 页 →</button></div>`
      )
    } else if (chunk.type === "text") {
      const paragraphs = (chunk.text || "").split("\n")
      const pParts: string[] = []
      for (const p of paragraphs) {
        if (p.replace(/[\s\u3000]/g, "").length === 0) {
          pParts.push('<div class="empty-line"></div>')
        } else {
          pParts.push(`<p class="paragraph">${formatPixivRubyToHtml(p)}</p>`)
        }
      }
      bodyHtmlParts.push(
        `<div id="${chunk.id}" class="text-chunk-block" data-page="${currentPage}" data-chunk-id="${chunk.id}">${pParts.join("\n")}</div>`
      )
    }
  }

  const safeTargetId = JSON.stringify(targetChunkId || null)
  const safeTargetPage = JSON.stringify(typeof targetPage === "number" ? targetPage : null)

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
<meta name="color-scheme" content="light dark">
<style>
${themeCssVars}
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
    background: ${ambientBgCss || "transparent"};
    opacity: ${ambientActive ? 1 : 0};
    transition: background 0.4s ease, opacity 0.4s ease;
  }
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: ${ambientActive ? "transparent !important" : "var(--bg-color)"};
    color: var(--text-color);
  }
  .vertical-container {
    width: 100%;
    height: 100%;
    min-height: 100%;
    padding: 24px 20px;
    overflow-x: auto;
    overflow-y: hidden;
    -webkit-overflow-scrolling: touch;
    writing-mode: vertical-rl;
    -webkit-writing-mode: vertical-rl;
    text-orientation: upright;
    -webkit-text-orientation: upright;
    font-family: ${fontFamily};
    font-size: ${settings.fontSize}px;
    font-weight: ${fontWeight};
    line-height: ${lineHeight};
    letter-spacing: 0.06em;
    display: inline-block;
  }
  .text-chunk-block {
    display: inline-block;
  }
  .paragraph {
    margin: 0 10px;
    white-space: pre-wrap;
    line-break: strict;
    word-break: break-all;
  }
  .empty-line {
    width: 14px;
    height: 100%;
    display: inline-block;
  }
  .chapter-block {
    margin: 0 24px;
    border-left: 2px solid var(--divider-color);
    padding-left: 12px;
  }
  .chapter-tag {
    font-size: 0.7em;
    font-weight: bold;
    color: var(--accent-color);
    margin-bottom: 4px;
  }
  .chapter-title {
    margin: 0;
    font-size: 1.25em;
    font-weight: bold;
    color: var(--text-color);
  }
  .page-divider {
    margin: 0 20px;
    padding: 0 8px;
    border-left: 1px dashed var(--divider-color);
    display: flex;
    align-items: center;
  }
  .page-badge {
    font-size: 0.75em;
    color: var(--secondary-text-color);
    padding: 4px 8px;
  }
  .illust-block {
    margin: 0 16px;
    display: inline-flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    vertical-align: middle;
  }
  .novel-img {
    max-height: 75vh;
    max-width: 75vw;
    border-radius: 8px;
    object-fit: contain;
    box-shadow: 0 2px 10px rgba(0, 0, 0, 0.12);
  }
  .pixiv-illust-card {
    display: flex;
    flex-direction: column;
    align-items: center;
    cursor: pointer;
  }
  .illust-caption {
    margin-top: 8px;
    font-size: 0.75em;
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
    background: rgba(128, 128, 128, 0.1);
    border-radius: 8px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    border: 1px dashed var(--divider-color);
  }
  .illust-spinner {
    width: 20px;
    height: 20px;
    border: 2px solid var(--divider-color);
    border-top-color: var(--accent-color);
    border-radius: 50%;
    animation: spin 0.8s linear infinite;
  }
  @keyframes spin {
    to { transform: rotate(360deg); }
  }
  .illust-hint {
    font-size: 0.7em;
    color: var(--secondary-text-color);
    writing-mode: horizontal-tb;
    -webkit-writing-mode: horizontal-tb;
  }
  .jump-btn {
    background: rgba(0, 122, 255, 0.1);
    color: var(--accent-color);
    border: 1px solid var(--accent-color);
    border-radius: 6px;
    padding: 6px 12px;
    font-size: 0.8em;
    cursor: pointer;
    writing-mode: horizontal-tb;
    -webkit-writing-mode: horizontal-tb;
    display: inline-block;
  }
  ruby rt {
    font-size: 0.55em;
    color: var(--secondary-text-color);
  }
  a {
    color: var(--accent-color);
    text-decoration: underline;
  }
</style>
</head>
<body>
  <div id="ambient-bg-layer" class="ambient-bg-layer"></div>
  <div class="vertical-container">
    <div id="novel-start-anchor" style="width: 1px; height: 100%; display: inline-block; visibility: hidden; margin: 0; padding: 0;"></div>
    ${bodyHtmlParts.join("\n")}
  </div>
  <script>
    var targetChunkId = ${safeTargetId};
    var targetPage = ${safeTargetPage};

    window.updateAmbientBackground = function(bgCss, enabled) {
      var layer = document.getElementById("ambient-bg-layer");
      if (layer) {
        if (enabled && bgCss) {
          layer.style.background = bgCss;
          layer.style.opacity = "1";
          document.documentElement.style.setProperty("background-color", "transparent", "important");
          document.body.style.setProperty("background-color", "transparent", "important");
        } else {
          layer.style.opacity = "0";
          document.documentElement.style.setProperty("background-color", "var(--bg-color)", "important");
          document.body.style.setProperty("background-color", "var(--bg-color)", "important");
        }
      }
    };

    window.applyTypography = function(config) {
      if (!config) return;
      var container = document.querySelector(".vertical-container");
      if (config.fontFamily && container) {
        container.style.fontFamily = config.fontFamily;
      }
      if (config.fontSize && container) {
        container.style.fontSize = config.fontSize + "px";
      }
      if (config.fontWeight && container) {
        container.style.fontWeight = config.fontWeight;
      }
      if (config.lineHeight && container) {
        container.style.lineHeight = config.lineHeight;
      }
    };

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

    function handleLinkClick(url) {
      if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.openLink) {
        window.webkit.messageHandlers.openLink.postMessage({ url: url });
      }
    }

    window.updateNovelImage = function(chunkId, dataUrl, title, author, illustId) {
      var container = document.getElementById(chunkId);
      if (!container) return;
      if (illustId) {
        var captionHtml = '';
        if (title) {
          captionHtml = '<div class="illust-caption"><span class="illust-title">' + (title || '') + '</span>' + (author ? '<span class="illust-author"> · by ' + (author || '') + '</span>' : '') + '</div>';
        }
        container.innerHTML = '<div class="pixiv-illust-card" onclick="handleOpenIllust(' + illustId + ')">' +
          '<img class="novel-img" src="' + dataUrl + '" />' +
          captionHtml +
          '</div>';
      } else {
        container.innerHTML = '<img class="novel-img" src="' + dataUrl + '" />';
      }
    };

    function scrollToNovelStart() {
      var anchor = document.getElementById("novel-start-anchor");
      if (anchor && typeof anchor.scrollIntoView === "function") {
        try {
          anchor.scrollIntoView({ inline: "start", block: "start", behavior: "instant" });
        } catch (e) {
          anchor.scrollIntoView(true);
        }
      }
      var container = document.querySelector(".vertical-container");
      var maxScroll = Math.max(
        container ? container.scrollWidth : 0,
        document.documentElement ? document.documentElement.scrollWidth : 0,
        document.body ? document.body.scrollWidth : 0,
        window.innerWidth || 0,
        1000000
      );
      if (container) container.scrollLeft = maxScroll;
      window.scrollTo(maxScroll, 0);
    }

    var isRestoringOrResizing = false;
    var resizeRestoreTimer = null;

    function restoreProgress(customTargetId) {
      var chunkToFind = customTargetId || targetChunkId;
      if (chunkToFind && chunkToFind !== "novel-top-anchor" && chunkToFind !== "chunk-0") {
        var el = document.getElementById(chunkToFind);
        if (el && typeof el.scrollIntoView === "function") {
          try {
            el.scrollIntoView({ inline: "start", block: "start", behavior: "instant" });
            return true;
          } catch (e) {
            el.scrollIntoView(true);
            return true;
          }
        }
      }
      if (targetPage && targetPage > 1 && !customTargetId) {
        var pageEl = document.getElementById("page-" + targetPage);
        if (pageEl && typeof pageEl.scrollIntoView === "function") {
          try {
            pageEl.scrollIntoView({ inline: "start", block: "start", behavior: "instant" });
            return true;
          } catch (e) {
            pageEl.scrollIntoView(true);
            return true;
          }
        }
      }
      if (!customTargetId) {
        scrollToNovelStart();
      }
      return false;
    }

    window.restoreToChunk = function(chunkId) {
      var target = chunkId || targetChunkId;
      if (!target) return;
      targetChunkId = target;
      isRestoringOrResizing = true;
      if (scrollTimer) clearTimeout(scrollTimer);
      restoreProgress(target);
      var attempts = [40, 100, 220, 450];
      attempts.forEach(function(d) {
        setTimeout(function() {
          restoreProgress(target);
        }, d);
      });
      setTimeout(function() {
        isRestoringOrResizing = false;
      }, 600);
    };

    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", function() { restoreProgress(); });
    } else {
      restoreProgress();
    }
    window.addEventListener("load", function() {
      restoreProgress();
      setTimeout(function() { restoreProgress(); }, 50);
      setTimeout(function() { restoreProgress(); }, 150);
      setTimeout(function() { restoreProgress(); }, 350);
      setTimeout(function() { restoreProgress(); }, 700);
    });
    requestAnimationFrame(function() { restoreProgress(); });

    var scrollTimer = null;
    function reportProgress() {
      if (isRestoringOrResizing) return;

      // 1. 尝试通过多点采样定位
      var samplePoints = [
        [Math.max(10, window.innerWidth - 40), 100],
        [Math.max(10, window.innerWidth - 80), 150],
        [Math.max(10, window.innerWidth - 120), 200],
        [Math.max(10, window.innerWidth - 160), 250],
        [window.innerWidth / 2, 150]
      ];
      var foundEl = null;
      for (var i = 0; i < samplePoints.length; i++) {
        var el = document.elementFromPoint(samplePoints[i][0], samplePoints[i][1]);
        while (el && !el.getAttribute("data-chunk-id") && el !== document.body && el !== document.documentElement) {
          el = el.parentElement;
        }
        if (el && el.getAttribute("data-chunk-id")) {
          foundEl = el;
          break;
        }
      }

      // 2. 若采样未命中（如落在空白或间距），通过几何位置计算视口右侧最贴近的分块
      if (!foundEl) {
        var allChunks = document.querySelectorAll("[data-chunk-id]");
        var bestEl = null;
        var bestDist = 999999;
        for (var j = 0; j < allChunks.length; j++) {
          var rect = allChunks[j].getBoundingClientRect();
          if (rect.right > 0 && rect.left < window.innerWidth) {
            var dist = Math.abs(rect.right - window.innerWidth);
            if (dist < bestDist) {
              bestDist = dist;
              bestEl = allChunks[j];
            }
          }
        }
        foundEl = bestEl;
      }

      if (foundEl && foundEl.getAttribute("data-chunk-id")) {
        var chunkId = foundEl.getAttribute("data-chunk-id");
        var pageNum = parseInt(foundEl.getAttribute("data-page") || "1", 10);
        targetChunkId = chunkId;
        if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.onProgressChange) {
          window.webkit.messageHandlers.onProgressChange.postMessage({
            chunkId: chunkId,
            page: pageNum
          });
        }
      }
    }

    var vContainer = document.querySelector(".vertical-container");
    if (vContainer) {
      vContainer.addEventListener("scroll", function() {
        if (isRestoringOrResizing) return;
        if (scrollTimer) clearTimeout(scrollTimer);
        scrollTimer = setTimeout(reportProgress, 80);
      }, { passive: true });
      vContainer.addEventListener("touchend", function() {
        if (isRestoringOrResizing) return;
        setTimeout(reportProgress, 20);
      }, { passive: true });
    }
    window.addEventListener("scroll", function() {
      if (isRestoringOrResizing) return;
      if (scrollTimer) clearTimeout(scrollTimer);
      scrollTimer = setTimeout(reportProgress, 80);
    }, { passive: true });
    window.addEventListener("touchend", function() {
      if (isRestoringOrResizing) return;
      setTimeout(reportProgress, 20);
    }, { passive: true });
    window.addEventListener("resize", function() {
      isRestoringOrResizing = true;
      if (scrollTimer) clearTimeout(scrollTimer);
      if (resizeRestoreTimer) clearTimeout(resizeRestoreTimer);
      resizeRestoreTimer = setTimeout(function() {
        if (targetChunkId) {
          window.restoreToChunk(targetChunkId);
        } else {
          isRestoringOrResizing = false;
        }
      }, 120);
    });
    // ---- 浮动控件显隐：滚动时隐藏、停下后显示；轻点正文切换（与沉浸阅读器同口径）----
    var chromeScrollTimer = null;
    var chromeScrolling = false;
    function postChromeScrollState(scrolling) {
      if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.onScrollState) {
        window.webkit.messageHandlers.onScrollState.postMessage({ scrolling: scrolling });
      }
    }
    function notifyChromeScrolling() {
      if (isRestoringOrResizing) return;
      if (!chromeScrolling) {
        chromeScrolling = true;
        postChromeScrollState(true);
      }
      if (chromeScrollTimer) clearTimeout(chromeScrollTimer);
      chromeScrollTimer = setTimeout(function() {
        chromeScrolling = false;
        postChromeScrollState(false);
      }, 1400);
    }
    window.addEventListener("scroll", notifyChromeScrolling, { passive: true });
    if (vContainer) vContainer.addEventListener("scroll", notifyChromeScrolling, { passive: true });
    document.addEventListener("click", function(e) {
      var selection = window.getSelection();
      if (selection && selection.toString().trim().length > 0) return;
      var target = e.target;
      if (!target || !target.closest) return;
      if (target.closest("button") || target.closest("a") || target.closest("img") || target.closest(".pixiv-illust-card") || target.closest(".illust-placeholder")) {
        return;
      }
      if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.toggleControls) {
        window.webkit.messageHandlers.toggleControls.postMessage({});
      }
    });

    document.addEventListener("visibilitychange", function() {
      reportProgress();
    });
    window.addEventListener("pagehide", function() {
      reportProgress();
    });
  </script>
</body>
</html>`
}

/**
 * 竖排 Web 渲染引擎组件（文库本直书，横向翻阅）
 */
function NovelVerticalReaderView(props: {
  novelId?: number
  chunks: NovelChunkItem[]
  settings: NovelReaderSettings
  targetChunkId?: string | null
  targetPage?: number
  ambientEnabled?: boolean
  ambientPalette?: IllustAmbientPalette | null
  ambientAlgorithm?: AmbientAlgorithm
  jumpTarget?: { id: string; nonce: number } | null
  onProgressChange?: (page: number, chunkId?: string) => void
  onJumpToPage?: (page: number) => void
  onToggleChrome?: () => void
  onScrollStateChange?: (scrolling: boolean) => void
}) {
  const {
    novelId,
    chunks,
    settings,
    targetChunkId,
    targetPage,
    ambientEnabled,
    ambientPalette,
    ambientAlgorithm,
    jumpTarget,
    onProgressChange,
    onJumpToPage,
    onToggleChrome,
    onScrollStateChange,
  } = props

  const { height: screenHeight, isiPad, isLandscape } = useLayoutMetrics()

  const containerHeight = useMemo(() => {
    const margin = isiPad ? (isLandscape ? 180 : 220) : 200
    return Math.max(480, Math.round(screenHeight - margin))
  }, [screenHeight, isiPad, isLandscape])

  const [imageCache, setImageCache] = useState<
    Record<
      string,
      { dataUrl: string; title?: string; author?: string; illustId?: number }
    >
  >(() => {
    const initial: Record<
      string,
      { dataUrl: string; title?: string; author?: string; illustId?: number }
    > = {}
    for (const chunk of chunks) {
      if (chunk.type === "uploadedimage") {
        const url = getUploadedImageUrl(chunk.info)
        if (url) {
          const path = cachedFilePath(url)
          if (path) {
            const dataUrl = getLocalImageDataUrl(path)
            if (dataUrl) {
              initial[chunk.id] = { dataUrl }
            }
          }
        }
      }
    }
    return initial
  })

  const imageCacheRef = useRef(imageCache)
  imageCacheRef.current = imageCache

  const onProgressChangeRef = useRef(onProgressChange)
  onProgressChangeRef.current = onProgressChange
  const onJumpToPageRef = useRef(onJumpToPage)
  onJumpToPageRef.current = onJumpToPage
  const onToggleChromeRef = useRef(onToggleChrome)
  onToggleChromeRef.current = onToggleChrome
  const onScrollStateChangeRef = useRef(onScrollStateChange)
  onScrollStateChangeRef.current = onScrollStateChange
  const novelIdRef = useRef(novelId)
  novelIdRef.current = novelId
  const currentChunkIdRef = useRef<string | null>(targetChunkId ?? null)

  // 保持稳定的 WebViewController 单例
  const controllerRef = useRef<WebViewController | null>(null)
  if (!controllerRef.current) {
    controllerRef.current = new WebViewController()
  }
  const controller = controllerRef.current

  const isDark = useEffectiveIsDark()
  const ambientActive = ambientEnabled && !!ambientPalette
  const ambientBgCss = generateAmbientBackgroundCss(
    ambientPalette,
    ambientAlgorithm ?? "classic",
    isDark
  )

  // 环境光只更新当前已完成加载的文档；串行发送避免慢 JS 回包造成新旧配色倒序。
  const readerAliveRef = useRef(true)
  const htmlGenerationRef = useRef(0)
  const readyGenerationRef = useRef(0)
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

  // 仅真正卸载才释放控制器；换作品/重建 HTML 只令旧加载与补发失效。
  useEffect(() => {
    return () => {
      readerAliveRef.current = false
      htmlGenerationRef.current += 1
      readyGenerationRef.current = 0
      try {
        controllerRef.current?.dispose()
      } catch {}
    }
  }, [])

  // 监听容器高度/横竖屏变化：通知 WebKit 重新精准锚定到当前 Chunk ID
  useEffect(() => {
    const ctrl = controllerRef.current
    if (!ctrl) return
    const chunkId = currentChunkIdRef.current
    const script = `if (window.restoreToChunk) { window.restoreToChunk(${JSON.stringify(chunkId || null)}); }`
    const timer = setTimeout(() => {
      void ctrl.evaluateJavaScript(script).catch(() => {})
    }, 180)
    return () => clearTimeout(timer)
  }, [containerHeight])

  // 外部（目录 / 正文里的 [jump:]）下发的跳转：竖排正文在 WebView 内部，
  // SwiftUI 的 ScrollViewReader 找不到章节节点，只能转成 JS 调用。
  useEffect(() => {
    if (!jumpTarget) return
    const ctrl = controllerRef.current
    if (!ctrl) return
    const script = `if (window.restoreToChunk) { window.restoreToChunk(${JSON.stringify(
      jumpTarget.id
    )}); }`
    const timer = setTimeout(() => {
      void ctrl.evaluateJavaScript(script).catch(() => {})
    }, 60)
    return () => clearTimeout(timer)
  }, [jumpTarget?.nonce])

  // 同一控制器的 message handler 只注册一次，回调从 ref 读取最新业务状态。
  useEffect(() => {
    const ctrl = controllerRef.current
    if (!ctrl) return

    void ctrl.addScriptMessageHandler("onProgressChange", (data: any) => {
      if (!data) return
      const page = typeof data.page === "number" ? data.page : 1
      const chunkId = typeof data.chunkId === "string" ? data.chunkId : undefined
      if (chunkId) {
        currentChunkIdRef.current = chunkId
      }
      const id = novelIdRef.current
      if (id) {
        recordNovelProgress(id, page, chunkId)
      }
      onProgressChangeRef.current?.(page, chunkId)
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
        onJumpToPageRef.current?.(page)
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

    void ctrl.addScriptMessageHandler("toggleControls", () => {
      onToggleChromeRef.current?.()
    }).catch(() => {})

    void ctrl.addScriptMessageHandler("onScrollState", (data: any) => {
      onScrollStateChangeRef.current?.(Boolean(data?.scrolling))
    }).catch(() => {})

  }, [])

  // 作品/正文变更才重建文档，首帧仍使用本次渲染的环境光快照。
  useEffect(() => {
    const generation = ++htmlGenerationRef.current
    readyGenerationRef.current = 0
    const ctrl = controllerRef.current
    if (!ctrl || chunks.length === 0) return

    const html = buildVerticalHtml(
      chunks,
      settings,
      targetChunkId,
      targetPage,
      imageCacheRef.current,
      ambientActive,
      ambientBgCss
    )

    void (async () => {
      const loaded = await ctrl.loadHTML(html)
      // loadHTML 被替代/取消时返回 false；旧代次和卸载后的完成不能开闸。
      if (!loaded || !readerAliveRef.current || generation !== htmlGenerationRef.current) return
      readyGenerationRef.current = generation
      syncAmbient()
    })().catch(() => {})

    return () => {
      if (generation === htmlGenerationRef.current) {
        htmlGenerationRef.current += 1
        readyGenerationRef.current = 0
      }
    }
  }, [novelId, chunks])

  // 当环境光色板异步就绪或设置变更时，动态平滑热更新 WebKit 内部画布
  useEffect(() => {
    syncAmbient()
  }, [ambientPalette, ambientAlgorithm, isDark, ambientActive])

  // 实时响应字体、字号、字重、行距变更（0ms 毫秒级即时生效）
  useEffect(() => {
    const ctrl = controllerRef.current
    if (!ctrl) return

    let fontFamily = "-apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif"
    if (settings.fontId === "songti") {
      fontFamily = "ui-serif, 'Songti SC', 'Source Han Serif SC', serif"
    } else if (settings.fontId === "kaiti") {
      fontFamily = "'Kaiti SC', 'STKaiti', serif"
    } else if (settings.fontId === "yuanti") {
      fontFamily = "'Yuanti SC', 'STYuan', sans-serif"
    } else if (settings.fontId === "hiragino_mincho") {
      fontFamily = "'Hiragino Mincho ProN', 'HiraMinProN-W3', serif"
    } else if (settings.fontId === "hiragino_maru") {
      fontFamily = "'Hiragino Maru Gothic ProN', 'HiraMaruProN-W4', sans-serif"
    } else if (settings.fontId === "hiragino_sans") {
      fontFamily = "'Hiragino Sans', 'Hiragino Kaku Gothic ProN', sans-serif"
    } else {
      const fontName = resolveFontName(settings.fontId, settings.customFontPostscriptName)
      if (fontName) {
        fontFamily = `"${fontName}", -apple-system, BlinkMacSystemFont, sans-serif`
      }
    }

    const weightMap: Record<string, string> = {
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
    const fontWeight = weightMap[settings.fontWeight] || "400"
    const lineSpacing = calculateLineSpacing(settings.fontSize, settings.lineSpacingLevel)
    const lineHeight = ((settings.fontSize + lineSpacing) / settings.fontSize).toFixed(2)

    const script = `if (window.applyTypography) { window.applyTypography(${JSON.stringify({
      fontFamily,
      fontSize: settings.fontSize,
      fontWeight,
      lineHeight,
    })}); }`

    void ctrl.evaluateJavaScript(script).catch(() => {})
  }, [settings])

  // 异步拉取正文插图与引用的 Pixiv 插画
  useEffect(() => {
    let active = true

    for (const chunk of chunks) {
      if (chunk.type === "uploadedimage") {
        const url = getUploadedImageUrl(chunk.info)
        if (!url || imageCacheRef.current[chunk.id]?.dataUrl) continue

        loadImage(url, -1000)
          .then((path) => {
            if (!active || !path) return
            const dataUrl = getLocalImageDataUrl(path)
            if (!dataUrl) return
            setImageCache((prev: any) => ({
              ...prev,
              [chunk.id]: { dataUrl },
            }))
            void controller
              .evaluateJavaScript(
                `if (window.updateNovelImage) { window.updateNovelImage(${JSON.stringify(
                  chunk.id
                )}, ${JSON.stringify(dataUrl)}); }`
              )
              .catch(() => {})
          })
          .catch(() => {})
      } else if (chunk.type === "pixivimage" && chunk.illustId) {
        if (imageCacheRef.current[chunk.id]?.dataUrl) continue
        const illustId = chunk.illustId
        const pageIdx = Math.max(0, (chunk.page || 1) - 1)

        session
          .call((token) => illustrationDetail(illustId, token))
          .then(async (illust: PixivIllustration) => {
            if (!active || !illust) return
            const url = imageUrlOf(illust, pageIdx, "large")
            if (!url) return
            const path = await loadImage(url, -1000)
            if (!active || !path) return
            const dataUrl = getLocalImageDataUrl(path)
            if (!dataUrl) return
            const title = illust.title || `Pixiv 插画 #${illustId}`
            const author = illust.user?.name || ""
            setImageCache((prev: any) => ({
              ...prev,
              [chunk.id]: { dataUrl, title, author, illustId },
            }))
            void controller
              .evaluateJavaScript(
                `if (window.updateNovelImage) { window.updateNovelImage(${JSON.stringify(
                  chunk.id
                )}, ${JSON.stringify(dataUrl)}, ${JSON.stringify(title)}, ${JSON.stringify(
                  author
                )}, ${illustId}); }`
              )
              .catch(() => {})
          })
          .catch(() => {})
      }
    }

    return () => {
      active = false
    }
  }, [chunks, controller])

  return (
    <VStack
      key="novel-webview-vertical"
      frame={{ maxWidth: "infinity", height: containerHeight }}
    >
      <WebView controller={controller} />
    </VStack>
  )
}

/**
 * 小说正文统一渲染引擎组件：
 * 1. 横排模式：原生 SwiftUI 节点树，直接融入外层全局 ScrollView，整页一体化滚动，完全杜绝嵌套滚动；
 * 2. 竖排模式：WebKit 文库本直书引擎，横向翻阅，支持标点悬挂旋转与右对齐注音假名。
 */
export function NovelReaderView(props: {
  novelId?: number
  text: string
  title?: string
  markerPage?: number | null
  currentPage?: number
  textEmbeddedImages?: Record<string, TextEmbeddedImage>
  ambientEnabled?: boolean
  ambientPalette?: IllustAmbientPalette | null
  ambientAlgorithm?: AmbientAlgorithm
  onJumpToPage?: (page: number) => void
  jumpTarget?: { id: string; nonce: number } | null
  onToggleChrome?: () => void
  onScrollStateChange?: (scrolling: boolean) => void
  onReady?: (totalPages: number, chapters: NovelChapterEntry[]) => void
  onProgressChange?: (page: number, chunkId?: string) => void
  onChunkVisible?: (chunkId: string) => void
}) {
  const {
    novelId,
    text,
    textEmbeddedImages,
    markerPage,
    currentPage = 1,
    ambientEnabled,
    ambientPalette,
    ambientAlgorithm,
    onJumpToPage,
    onReady,
    onProgressChange,
    onChunkVisible,
    jumpTarget,
    onToggleChrome,
    onScrollStateChange,
  } = props

  const [settings, setSettings] = useState<NovelReaderSettings>(() =>
    loadNovelReaderSettings()
  )

  useEffect(() => {
    return onNovelReaderSettingsChanged((updated) => {
      setSettings(updated)
    })
  }, [])

  // 同步初始化分块
  const syncChunks = useMemo(() => {
    if (!text) return []
    if (text.length <= 100000) {
      return parseNovelToChunks(text, textEmbeddedImages)
    }
    return null
  }, [text, textEmbeddedImages])

  const [asyncChunks, setAsyncChunks] = useState<NovelChunkItem[] | null>(null)
  const chunks = syncChunks ?? asyncChunks ?? []

  const onReadyRef = useRef(onReady)
  onReadyRef.current = onReady

  useEffect(() => {
    let active = true
    if (syncChunks) {
      setAsyncChunks(null)
      const total = Math.max(1, groupChunksByPage(syncChunks).length)
      onReadyRef.current?.(total, getNovelChapters(syncChunks))
      return
    }

    void Promise.resolve().then(() => {
      const parsed = parseNovelToChunks(text, textEmbeddedImages)
      if (active) {
        setAsyncChunks(parsed)
        const total = Math.max(1, groupChunksByPage(parsed).length)
        onReadyRef.current?.(total, getNovelChapters(parsed))
      }
    })

    return () => {
      active = false
    }
  }, [text, textEmbeddedImages, syncChunks])

  // 竖向排版模式（独立 WebKit 文库本直书引擎，横向翻阅）
  if (settings.layoutDirection === "vertical") {
    if (chunks.length === 0) {
      return (
        <VStack spacing={0} frame={{ maxWidth: "infinity", height: 60 }} alignment="center">
          <Spacer />
          <ProgressView progressViewStyle="circular" />
          <Spacer />
        </VStack>
      )
    }

    const savedProgress = novelId ? getNovelProgress(novelId) : undefined
    const targetChunkId = savedProgress?.chunkId ?? null
    const targetPage = savedProgress?.page ?? currentPage ?? markerPage ?? 1

    return (
      <NovelVerticalReaderView
        novelId={novelId}
        chunks={chunks}
        settings={settings}
        targetChunkId={targetChunkId}
        targetPage={targetPage}
        ambientEnabled={ambientEnabled}
        ambientPalette={ambientPalette}
        ambientAlgorithm={ambientAlgorithm}
        jumpTarget={jumpTarget}
        onProgressChange={(page, chunkId) => {
          onProgressChange?.(page, chunkId)
          if (chunkId) onChunkVisible?.(chunkId)
        }}
        onJumpToPage={onJumpToPage}
        onToggleChrome={onToggleChrome}
        onScrollStateChange={onScrollStateChange}
      />
    )
  }

  // 横向排版模式（原生 SwiftUI 节点树，直接融入外层 ScrollView 参与整页连续平滑滚动与 0ms 精确跳转）
  if (chunks.length === 0) {
    return (
      <VStack spacing={0} frame={{ maxWidth: "infinity", height: 60 }} alignment="center">
        <Spacer />
        <ProgressView progressViewStyle="circular" />
        <Spacer />
      </VStack>
    )
  }

  return (
    <VStack
      scrollTargetLayout={true}
      alignment="leading"
      spacing={0}
      frame={{ maxWidth: "infinity" }}
      onTapGesture={onToggleChrome}
    >
      {/* 顶部锚点 */}
      <VStack key="novel-top-anchor" frame={{ height: 0 }} />

      {/* 第 1 页的书签样式由 page-1 分页节点统一渲染（与第 2 页及以上一致），此处不再单独提示 */}

      {/* 整篇一次渲染：多页合并为同一页面，[newpage] 只作为正文里的「第 N 页」分隔条存在。
          每个分块挂载精准 key (SwiftUI 节点标识符)，直接作为 scrollTargetLayout 的直接子节点，
          供目录 / 书签 / [jump:] 的 ScrollViewReader 精确定位与实时进度感知。 */}
      {chunks.map((item) => (
        <VStack
          key={item.id}
          alignment="leading"
          spacing={0}
          frame={{ maxWidth: "infinity" }}
          textSelection={true}
        >
          <NovelChunkRenderer
            item={item}
            markerPage={markerPage}
            settings={settings}
            onJumpToPage={onJumpToPage}
          />
        </VStack>
      ))}
    </VStack>
  )
}

export const NovelReaderWebView = NovelReaderView
