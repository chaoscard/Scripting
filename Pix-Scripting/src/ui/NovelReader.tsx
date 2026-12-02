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

/** pixiv 行内包裹式样式：加粗 / 斜体（官方帮助 235584168 只列了这两种） */
export type NovelInlineStyle = "bold" | "italic"

export type NovelInlineToken =
  | { kind: "text"; text: string }
  | { kind: "style"; style: NovelInlineStyle; children: NovelInlineToken[] }
  /** 着重号：[[emphasismark:文本>・]]，符号由标记自带 */
  | { kind: "emphasis"; mark: string; children: NovelInlineToken[] }
  | { kind: "ruby"; base: string; ruby: string }
  | { kind: "link"; label: string; url: string }

// 标记头：1~2 个方括号（半角/全角）+ 标记名 + 冒号（半角/全角）。
// 官方标签名只有这五个：rb / jumpuri / emphasismark / b / i
// pixiv 同时接受 [b:x] 与 [[b:x]]，所以开括号层数要记下来，关闭时按同层数消费。
const INLINE_TAG_RE = /^(\[{1,2})\s*(rb|jumpuri|emphasismark|b|i)\s*[:：]/i

const INLINE_STYLE_MAP: Record<string, NovelInlineStyle> = {
  b: "bold",
  i: "italic",
}

/** 着重号默认符号：标记里没写 `>符号` 时用它 */
const DEFAULT_EMPHASIS_MARK = "・"

const MAX_INLINE_DEPTH = 12

interface InlineTagParseResult {
  token: NovelInlineToken
  next: number
}

/** 统计 index 处连续出现的结束括号数量（最多 max 个） */
function countInlineClosers(src: string, index: number, max: number): number {
  let count = 0
  while (count < max) {
    const ch = src[index + count]
    if (ch !== "]") break
    count += 1
  }
  return count
}

/** 自闭合标记（rb / jumpuri）的内容里没有嵌套标记，取最近的结束括号即可 */
function findInlineClose(src: string, from: number): number {
  for (let i = from; i < src.length; i++) {
    const ch = src[i]
    if (ch === "]") return i
  }
  return -1
}

/** CSS 字符串字面量（着重号符号要放进 --em-mark） */
function cssQuotedString(value: string): string {
  const escaped = value.replace(/\\/g, "\\\\").replace(/'/g, "\\'").replace(/"/g, '\\"')
  return `'${escaped}'`
}

/**
 * `[[emphasismark:文本>・]]` 的第二个参数是着重号字符。
 * 文本部分允许嵌套标记，所以先递归解析，再从末尾的 text token 里析出 `>符号`。
 */
function splitEmphasisMark(tokens: NovelInlineToken[]): {
  children: NovelInlineToken[]
  mark: string
} {
  for (let i = tokens.length - 1; i >= 0; i--) {
    const token = tokens[i]
    if (token.kind !== "text") continue
    const matched = token.text.match(/(?:>|&gt;)\s*([\s\S]{1,2})\s*$/)
    if (!matched || matched.index === undefined) break
    const mark = matched[1].trim() || DEFAULT_EMPHASIS_MARK
    const rest = token.text.slice(0, matched.index)
    const children = tokens.slice()
    if (rest) children[i] = { kind: "text", text: rest }
    else children.splice(i, 1)
    return { children, mark }
  }
  return { children: tokens, mark: DEFAULT_EMPHASIS_MARK }
}

function tryParseInlineTag(src: string, start: number, depth: number): InlineTagParseResult | null {
  if (depth > MAX_INLINE_DEPTH) return null
  const head = src.slice(start).match(INLINE_TAG_RE)
  if (!head) return null

  const name = head[2].toLowerCase()
  const openLen = head[1].length >= 2 ? 2 : 1
  const contentStart = start + head[0].length
  const style = INLINE_STYLE_MAP[name]

  // ---- 自闭合标记：内容是一段扁平文本 ----
  if (!style && name !== "emphasismark") {
    const closeIndex = findInlineClose(src, contentStart)
    if (closeIndex < 0) return null
    const content = src.slice(contentStart, closeIndex).trim()
    const next = closeIndex + Math.max(1, countInlineClosers(src, closeIndex, openLen))
    if (!content) return null

    if (name === "rb") {
      const parts = content.split(/(?:>|&gt;)/)
      if (parts.length < 2) return null
      const base = parts[0].trim()
      const ruby = parts.slice(1).join(">").trim()
      if (!base || !ruby) return null
      return { token: { kind: "ruby", base, ruby }, next }
    }

    if (name === "jumpuri") {
      const parts = content.split(/(?:>|&gt;)/)
      if (parts.length < 2) return null
      const label = parts[0].trim()
      const url = parts.slice(1).join(">").trim()
      if (!label || !url) return null
      // 官方要求链接必须带协议（`example.com` 不认）；不满足就整段原样显示
      if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) return null
      return { token: { kind: "link", label, url }, next }
    }

    return null
  }

  // ---- 可嵌套的样式 / 着重号 ----
  const inner = parseInlineTokens(src, contentStart, depth + 1, true)
  if (inner.next >= src.length) return null
  const closers = countInlineClosers(src, inner.next, openLen)
  if (closers === 0) return null
  if (inner.tokens.length === 0) return null

  if (name === "emphasismark") {
    const { children, mark } = splitEmphasisMark(inner.tokens)
    if (children.length === 0) return null
    return { token: { kind: "emphasis", mark, children }, next: inner.next + closers }
  }

  if (!style) return null
  return {
    token: { kind: "style", style, children: inner.tokens },
    next: inner.next + closers,
  }
}

/** 老作品的传统记法：只认官方置换示例里的两种——《《文本》》→ 着重号、｜基准《假名》→ 注音 */
interface LegacyAngleParseResult {
  token: NovelInlineToken
  next: number
}

/** `｜基准《假名》`：竖线明确指定基准，基准可含任意字符 */
function parsePipeRuby(src: string, start: number): { token: NovelInlineToken; next: number } | null {
  const open = src.indexOf("《", start + 1)
  if (open < 0) return null
  const close = src.indexOf("》", open + 1)
  if (close < 0) return null
  const base = src.slice(start + 1, open).trim()
  const ruby = src.slice(open + 1, close).trim()
  if (!base || !ruby) return null
  if (/[\r\n]/.test(base)) return null
  return { token: { kind: "ruby", base, ruby }, next: close + 1 }
}

/** `《《文本》》` → 着重号（官方置换的第两种记法） */
function parseAngleMarkup(src: string, start: number): LegacyAngleParseResult | null {
  if (src[start + 1] !== "《") return null
  const close = src.indexOf("》》", start + 2)
  if (close < 0) return null
  const inner = src.slice(start + 2, close)
  if (!inner) return null
  return {
    token: {
      kind: "emphasis",
      mark: DEFAULT_EMPHASIS_MARK,
      children: parseInlineTokens(inner).tokens,
    },
    next: close + 2,
  }
}

/**
 * 单趟扫描 pixiv 行内标记，产出 token 树。
 * stopOnClose 为 true 时在结束括号处停下（不消费），交由调用方按开括号层数消费。
 */
export function parseInlineTokens(
  src: string,
  start = 0,
  depth = 0,
  stopOnClose = false
): { tokens: NovelInlineToken[]; next: number } {
  const tokens: NovelInlineToken[] = []
  let buffer = ""
  let i = start

  const flushText = () => {
    if (!buffer) return
    tokens.push({ kind: "text", text: buffer })
    buffer = ""
  }

  while (i < src.length) {
    const ch = src[i]

    if (stopOnClose && ch === "]") {
      flushText()
      return { tokens, next: i }
    }

    if (ch === "[" || ch === "［") {
      const parsed = tryParseInlineTag(src, i, depth)
      if (parsed) {
        flushText()
        tokens.push(parsed.token)
        i = parsed.next
        continue
      }
    }

    // 老作品的传统记法（未置换为特殊标签的《》写作）
    if (ch === "｜" || ch === "|") {
      const parsed = parsePipeRuby(src, i)
      if (parsed) {
        flushText()
        tokens.push(parsed.token)
        i = parsed.next
        continue
      }
    }

    if (ch === "《") {
      const parsed = parseAngleMarkup(src, i)
      if (parsed) {
        flushText()
        tokens.push(parsed.token)
        i = parsed.next
        continue
      }
    }

    buffer += ch
    i += 1
  }

  flushText()
  return { tokens, next: i }
}

/** token 树 → HTML（正文与章节标题用） */
export function renderInlineHtml(tokens: NovelInlineToken[]): string {
  return tokens
    .map((token) => {
      if (token.kind === "text") return escapeHtml(token.text)
      if (token.kind === "style") {
        const inner = renderInlineHtml(token.children)
        return token.style === "bold" ? `<strong>${inner}</strong>` : `<em>${inner}</em>`
      }
      if (token.kind === "emphasis") {
        // 着重号：符号由标记自带（・/﹅/○ 等），用 CSS 变量传给 text-emphasis；
        // 用 span 而不是 em，避免浏览器默认斜体与着重号叠在一起
        const mark = escapeHtml(cssQuotedString(token.mark))
        return `<span class="novel-emphasis" style="--em-mark:${mark}">${renderInlineHtml(token.children)}</span>`
      }
      if (token.kind === "ruby") {
        return `<ruby>${escapeHtml(token.base)}<rt>${escapeHtml(token.ruby)}</rt></ruby>`
      }
      return `<a class="novel-link" data-href="${escapeHtml(token.url)}">${escapeHtml(token.label)}</a>`
    })
    .join("")
}

/** token 树 → 纯文本（目录菜单、EPUB、分享文案用） */
export function renderInlineText(tokens: NovelInlineToken[]): string {
  return tokens
    .map((token) => {
      if (token.kind === "text") return token.text
      if (token.kind === "style") return renderInlineText(token.children)
      if (token.kind === "emphasis") return renderInlineText(token.children)
      if (token.kind === "ruby") return `${token.base}(${token.ruby})`
      return token.label
    })
    .join("")
}

/** 剥离全部行内标记后的纯文本（注音退化为「汉字(假名)」） */
export function formatPixivRubyText(rawText: string): string {
  if (!rawText) return ""
  return renderInlineText(parseInlineTokens(rawText).tokens)
}

/** 行内标记 → HTML：ruby / 加粗 / 斜体 / 着重号 / 超链接 */
export function formatPixivRubyToHtml(rawText: string): string {
  if (!rawText) return ""
  return renderInlineHtml(parseInlineTokens(rawText).tokens)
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

// 官方 grammar 只认半角方括号，全角［］一律当普通文字
function isNovelOpenBracket(ch: string): boolean {
  return ch === "["
}

// 官方 grammar 里章标题是 `[chapter:` + inlineTokens + `]`：
// 已知行内标记（[[rb:…]] / [b:…] / [[jumpuri:…]] / [[emphasismark:…]]）整块跳过，
// 其余的 `]` 就是标题结束；`[` 不是已知标记时当普通字符（`[chapter:第8章 [注] …` 会截断在第一个 `]`）。
function findChapterTitleEnd(line: string, from: number): number {
  let i = from
  while (i < line.length) {
    const ch = line[i]
    if (ch === "]") return i
    if (ch === "[") {
      const parsed = tryParseInlineTag(line, i, 0)
      if (parsed) {
        i = parsed.next
        continue
      }
    }
    i += 1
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

  // 官方只认半角方括号：`［chapter:…］` 必须原样显示，不能被当成章节标记
  m = rest.match(/^\[chapter\s*[:：]/i)
  if (m) {
    const titleStart = start + m[0].length
    const titleEnd = findChapterTitleEnd(line, titleStart)
    if (titleEnd >= 0) {
      // 标题裁剪后为空（`[chapter:]` / `[chapter:   ]`）官方一律不认，整行原样显示；
      // 解析层与目录必须同口径，不存在「解析出空章节但目录藏起来」的中间态
      const title = line.slice(titleStart, titleEnd).trim()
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
    // 标题保留原始标记：正文里由 renderInlineHtml 渲染（ruby / 加粗），
    // 目录菜单与 EPUB 走 formatPixivRubyText 退化为纯文本。
    state.items.push({
      type: "chapter",
      id: `chapter-${state.chapterIndex}`,
      title: tag.title.trim(),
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
    // 写法是 [[uploadedimage: 990000-1]]：`-N` 是多图上传里的序号，不是 id 的一部分。
    // API 返回的 key 两种形态都见过（带序号 / 不带），所以逐层尝试。
    const rawId = tag.imageId
    const seqMatch = rawId.match(/^(.+?)-(\d+)$/)
    const baseId = seqMatch ? seqMatch[1] : rawId
    const candidates = seqMatch ? [rawId, baseId] : [rawId]
    const info = textEmbeddedImages
      ? candidates.reduce<TextEmbeddedImage | undefined>((found, key) => {
          if (found) return found
          return (
            textEmbeddedImages[key] ||
            (textEmbeddedImages as any)[Number(key)] ||
            Object.values(textEmbeddedImages).find(
              (img: any) => img?.novelImageId === key || img?.id === key
            )
          )
        }, undefined)
      : undefined
    state.items.push({
      type: "uploadedimage",
      id: `up-${rawId}-${state.items.length}`,
      imageId: rawId,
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
    // 官方 app 实测：空标题章节不进目录（`[chapter:   ]` 解析期仍生成章节块）
    if (item.type === "chapter" && item.title) {
      chapters.push({ id: item.id, title: item.title })
    }
  }
  return chapters
}
