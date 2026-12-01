import type { TextEmbeddedImage } from "../types"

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
