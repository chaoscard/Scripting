import type {
  PixivAutocompleteResponse,
  PixivAutocompleteTag,
  PixivBookmarkDetail,
  PixivBookmarkDetailResponse,
  PixivBookmarkTag,
  PixivBookmarkTagListResponse,
  PixivComment,
  PixivCommentsResponse,
  PixivFollowDetail,
  PixivFollowDetailResponse,
  PixivIllustration,
  PixivIllustDetailResponse,
  PixivIllustListResponse,
  PixivIllustrationSeriesResponse,
  PixivNovel,
  PixivNovelDetail,
  PixivNovelDetailResponse,
  PixivNovelListResponse,
  PixivNovelMarker,
  PixivNovelMarkersResponse,
  PixivNovelSeriesResponse,
  PixivNotification,
  PixivNotificationListResponse,
  PixivisionArticle,
  PixivisionDetail,
  PixivPage,
  PixivWatchlistSeries,
  PixivWatchlistResponse,
  PixivTrendingTag,
  PixivTrendingTagsResponse,
  PixivTagDetail,
  PixivTagInfoResponse,
  PixivUserDetail,
  PixivUserPreview,
  PixivUserPreviewListResponse,
  PixivWebUserDetail,
  PixivWebUserTag,
  SearchOptions,
  TextEmbeddedImage,
  UgoiraMetadataResponse,
} from "../types"
import { DEFAULT_WEB_BASE_URL } from "../config"
import { getApiBaseUrl, getWebBaseUrl } from "../store/settings"
import { isPixivCookieDomain, clearPixivWebCookies } from "./auth"
import { session } from "./session"
import { notifyUserFollowChanged, recordUserFollowed } from "../store/userFollow"
import {
  notifyIllustBookmarkChanged,
  notifyNovelBookmarkChanged,
  notifyNovelMarkerChanged,
  notifyWatchlistChanged,
} from "../store/bookmarkSync"
import {
  apiGet,
  apiGetAbsolute,
  apiGetPublicJson,
  apiGetPublicText,
  apiGetText,
  apiPost,
  apiPostWebJson,
  PixivError,
  QueryParams,
} from "./client"

export type RecommendationKind = "illustration" | "manga"
export type NewWorkKind = "illustration" | "manga"
export type Visibility = "public" | "private"
export type FollowRestriction = "all" | Visibility
export type UserConnectionKind = "following" | "follower"

// ---------- 推荐 ----------

export async function recommendations(
  kind: RecommendationKind,
  accessToken: string
): Promise<PixivPage<PixivIllustration>> {
  const path =
    kind === "illustration" ? "/v1/illust/recommended" : "/v1/manga/recommended"
  const json = await apiGet<PixivIllustListResponse>(
    path,
    {
      filter: "for_ios",
      include_ranking_illusts: "true",
    },
    accessToken
  )
  return { items: json?.illusts ?? [], nextURL: json?.next_url ?? null }
}

// 小说推荐（/v1/novel/recommended，无需 filter=for_ios）
export async function recommendedNovels(
  accessToken: string
): Promise<PixivPage<PixivNovel>> {
  const json = await apiGet<PixivNovelListResponse>(
    "/v1/novel/recommended",
    {
      include_ranking_novels: "true",
    },
    accessToken
  )
  return { items: json?.novels ?? [], nextURL: json?.next_url ?? null }
}

// ---------- 最新作品 ----------

export async function newIllustrations(
  kind: NewWorkKind,
  accessToken: string
): Promise<PixivPage<PixivIllustration>> {
  const contentType = kind === "illustration" ? "illust" : "manga"
  const json = await apiGet<PixivIllustListResponse>(
    "/v1/illust/new",
    { filter: "for_ios", content_type: contentType },
    accessToken
  )
  return { items: json?.illusts ?? [], nextURL: json?.next_url ?? null }
}

export async function newNovels(
  accessToken: string
): Promise<PixivPage<PixivNovel>> {
  const json = await apiGet<PixivNovelListResponse>("/v1/novel/new", {}, accessToken)
  return { items: json?.novels ?? [], nextURL: json?.next_url ?? null }
}

export {
  pixivisionHome,
  nextPixivision,
  pixivisionByTag,
  pixivisionDetail,
  fetchPublicWebIllustDetail,
  parsePixivisionPage,
  parsePixivisionTagPage,
  parsePixivisionDetailPage,
  normalizePixivisionURL,
} from "./pixivision"

export async function ranking(
  mode: string,
  date: string | null,
  accessToken: string
): Promise<PixivPage<PixivIllustration>> {
  const query: Record<string, string> = { filter: "for_ios", mode }
  if (date) query["date"] = date
  const json = await apiGet<PixivIllustListResponse>("/v1/illust/ranking", query, accessToken)
  return { items: json?.illusts ?? [], nextURL: json?.next_url ?? null }
}

export async function novelRanking(
  mode: string,
  date: string | null,
  accessToken: string
): Promise<PixivPage<PixivNovel>> {
  const query: Record<string, string> = { mode }
  if (date) query["date"] = date
  const json = await apiGet<PixivNovelListResponse>("/v1/novel/ranking", query, accessToken)
  return { items: json?.novels ?? [], nextURL: json?.next_url ?? null }
}

// ---------- 关注动态 ----------

export async function followingNovels(
  restrict: FollowRestriction,
  accessToken: string
): Promise<PixivPage<PixivNovel>> {
  const json = await apiGet<PixivNovelListResponse>(
    "/v1/novel/follow",
    { restrict },
    accessToken
  )
  return { items: json?.novels ?? [], nextURL: json?.next_url ?? null }
}

export async function followingFeed(
  restrict: FollowRestriction,
  accessToken: string
): Promise<PixivPage<PixivIllustration>> {
  const json = await apiGet<PixivIllustListResponse>(
    "/v2/illust/follow",
    { filter: "for_ios", restrict },
    accessToken
  )
  return { items: json?.illusts ?? [], nextURL: json?.next_url ?? null }
}

export async function myPixivFeed(
  accessToken: string
): Promise<PixivPage<PixivIllustration>> {
  const json = await apiGet<PixivIllustListResponse>("/v2/illust/mypixiv", { filter: "for_ios" }, accessToken)
  return { items: json?.illusts ?? [], nextURL: json?.next_url ?? null }
}

export async function myPixivNovels(
  accessToken: string
): Promise<PixivPage<PixivNovel>> {
  const json = await apiGet<PixivNovelListResponse>("/v1/novel/mypixiv", {}, accessToken)
  return { items: json?.novels ?? [], nextURL: json?.next_url ?? null }
}

export async function watchlistManga(
  accessToken: string
): Promise<PixivPage<PixivWatchlistSeries>> {
  const json = await apiGet<PixivWatchlistResponse>("/v1/watchlist/manga", {}, accessToken)
  const items = json?.series ?? []
  return { items, nextURL: json?.next_url ?? null }
}

export async function watchlistNovels(
  accessToken: string
): Promise<PixivPage<PixivWatchlistSeries>> {
  const json = await apiGet<PixivWatchlistResponse>("/v1/watchlist/novel", {}, accessToken)
  const items = json?.series ?? []
  return { items, nextURL: json?.next_url ?? null }
}

export async function addWatchlistSeries(
  seriesID: number,
  kind: "manga" | "novel",
  accessToken: string
): Promise<void> {
  const endpoint = kind === "manga" ? "/v1/watchlist/manga/add" : "/v1/watchlist/novel/add"
  const body: Record<string, string> =
    kind === "manga"
      ? { illust_series_id: String(seriesID), series_id: String(seriesID) }
      : { novel_series_id: String(seriesID), series_id: String(seriesID) }
  await apiPost(endpoint, body, accessToken)
  notifyWatchlistChanged(seriesID, kind, true)
}

export async function deleteWatchlistSeries(
  seriesID: number,
  kind: "manga" | "novel",
  accessToken: string
): Promise<void> {
  const endpoint = kind === "manga" ? "/v1/watchlist/manga/delete" : "/v1/watchlist/novel/delete"
  const body: Record<string, string> =
    kind === "manga"
      ? { illust_series_id: String(seriesID), series_id: String(seriesID) }
      : { novel_series_id: String(seriesID), series_id: String(seriesID) }
  await apiPost(endpoint, body, accessToken)
  notifyWatchlistChanged(seriesID, kind, false)
}

// ---------- 收藏 ----------

export async function bookmarks(
  userID: number,
  restrict: Visibility,
  tag: string | null,
  accessToken: string
): Promise<PixivPage<PixivIllustration>> {
  const query: Record<string, string> = {
    user_id: String(userID),
    restrict,
  }
  if (tag) query["tag"] = tag
  const json = await apiGet<PixivIllustListResponse>("/v1/user/bookmarks/illust", query, accessToken)
  return { items: json?.illusts ?? [], nextURL: json?.next_url ?? null }
}

/** 收藏写入面板专用：App API（OAuth token，不依赖网页 cookie） */
export async function bookmarkTags(
  userID: number,
  restrict: Visibility,
  accessToken: string
): Promise<PixivPage<PixivBookmarkTag>> {
  const json = await apiGet<PixivBookmarkTagListResponse>(
    "/v1/user/bookmark-tags/illust",
    { user_id: String(userID), restrict },
    accessToken
  )
  return { items: json?.bookmark_tags ?? [], nextURL: json?.next_url ?? null }
}

export async function bookmarkDetail(
  id: number,
  accessToken: string
): Promise<PixivBookmarkDetail> {
  const json = await apiGet<PixivBookmarkDetailResponse>(
    "/v2/illust/bookmark/detail",
    { illust_id: String(id) },
    accessToken
  )
  const detail = json?.bookmark_detail
  const rawTags = Array.isArray(detail?.tags) ? detail.tags : []
  const tags = rawTags
    .map((tag: any) => ({
      name: typeof tag === "string" ? tag : tag?.name,
      is_registered:
        typeof tag === "string" ? true : tag?.is_registered === true,
    }))
    .filter(
      (tag: any): tag is { name: string; is_registered: boolean } =>
        typeof tag.name === "string" && tag.name.length > 0
    )
  return {
    is_bookmarked: detail?.is_bookmarked === true,
    tags,
    restrict: detail?.restrict === "private" ? "private" : "public",
  }
}

export async function addBookmark(
  id: number,
  restrict: Visibility,
  tags: string[],
  accessToken: string
): Promise<void> {
  const form: Record<string, string | string[]> = {
    illust_id: String(id),
    restrict,
  }
  const clean = tags.map((t) => t.trim()).filter((t) => t.length > 0)
  if (clean.length > 0) {
    form["tags[]"] = clean
  }
  await apiPost("/v2/illust/bookmark/add", form, accessToken)
  notifyIllustBookmarkChanged(id, true, restrict, clean)
}

export async function removeBookmark(
  id: number,
  accessToken: string
): Promise<void> {
  await apiPost(
    "/v1/illust/bookmark/delete",
    { illust_id: String(id) },
    accessToken
  )
  notifyIllustBookmarkChanged(id, false)
}

export async function deleteIllust(
  id: number,
  accessToken: string
): Promise<void> {
  await apiPost(
    "/v1/illust/delete",
    { illust_id: String(id) },
    accessToken
  )
}

// ---------- 搜索 ----------

/**
 * 格式化未加括号的连续 OR 词链
 */
function formatOrCluster(c: string[]): string {
  while (c[0] === "OR") c.shift()
  while (c[c.length - 1] === "OR") c.pop()
  return c.length > 1 ? `(${c.join(" ")})` : c.join(" ")
}

/**
 * 将顶层未被显式括号包裹的 OR 连续链自动加上优先级括号保护
 * 例如 "初音 OR 巡音 桜" 自动转译为 "(初音 OR 巡音) 桜"
 */
function wrapUnparenthesizedOrChains(text: string): string {
  if (!/\bOR\b/.test(text)) return text
  const placeholders: string[] = []
  let depth = 0, currentGroup = "", topLevel = ""

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === "(") { currentGroup += "("; depth++ }
    else if (ch === ")") {
      depth--
      currentGroup += ")"
      if (depth === 0) {
        placeholders.push(currentGroup)
        topLevel += `__PH_${placeholders.length - 1}__`
        currentGroup = ""
      }
    } else {
      if (depth > 0) currentGroup += ch
      else topLevel += ch
    }
  }

  if (/\bOR\b/.test(topLevel)) {
    const tokens = topLevel.split(/\s+/).filter(Boolean)
    const resultTokens: string[] = []
    let cluster: string[] = []
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i]
      if (t === "OR") cluster.push("OR")
      else if (tokens[i - 1] === "OR" || tokens[i + 1] === "OR") {
        cluster.push(t)
        if (tokens[i + 1] !== "OR") {
          resultTokens.push(formatOrCluster(cluster))
          cluster = []
        }
      } else {
        if (cluster.length) { resultTokens.push(formatOrCluster(cluster)); cluster = [] }
        resultTokens.push(t)
      }
    }
    if (cluster.length) resultTokens.push(formatOrCluster(cluster))
    topLevel = resultTokens.join(" ")
  }

  placeholders.forEach((ph, idx) => { topLevel = topLevel.replace(`__PH_${idx}__`, ph) })
  return topLevel
}

/**
 * 查询转译引擎：将用户输入的布尔运算符、英文逻辑词与符号编译为 Pixiv 服务端标准检索式
 * - 且（AND）：空格分隔（全角空格归一化为半角空格；支持独立成词的 and）
 * - 或（OR）：大写 OR、独立成词的 or（自动安全括号化）
 * - 排除（NOT）：前置空格的减号 -tag、独立成词的 not（支持 "A - B" 空格吸附）
 * - 标签字面量保护：完全释放 /、+ 以及标签固有的全半角消歧括号（如 Fate/Grand Order、Happy+、セイバー(Fate)、初音未来（vocaloid））
 * - 容错与优先级：含 OR 的全角括号转译为半角分组、手滑漏右括号自动闭合、复合排除 -(A B) 自动平铺为 -A -B
 */
export function compileSearchQuery(query: string): string {
  if (!query || typeof query !== "string") return ""
  let q = query.trim()
  if (!q) return ""

  // 1. 全角空白与中文标点归一化（中文全角括号归一化为 Pixiv 官方标准半角括号，全面契合手机中文输入法）
  q = q
    .replace(/\u3000/g, " ")
    .replace(/（/g, "(")
    .replace(/）/g, ")")
    .replace(/[—－]/g, "-")

  // 2. 减号智能吸附: "A - B" -> "A -B", "( - B" -> "(-B", "^- B" -> "-B"
  // 注意：A-B 中间无空格的连字符（如 R-18, B-PROJECT, To LOVEる -とらぶる-）绝不误伤
  q = q.replace(/(^|[\s(])[-—－]\s+(\S+)/g, "$1-$2")

  // 3. 独立成词的英文 not / or / and 转译为 Pixiv 原生规范操作符
  q = q.replace(/(^|[\s(])not\s+-?(\S+)/gi, "$1-$2")
  q = q.replace(/(^|[\s(])or([\s)]|$)/gi, "$1OR$2")
  q = q.replace(/(^|[\s(])and([\s)]|$)/gi, "$1 $2")

  // 3.5 漏空格智能补齐：括号内含空格或 OR 时，若紧贴词干（如 A(B C) 或 A(B OR C)）自动补空格，精准保护セイバー(Fate)等无空格消歧标签
  q = q.replace(/([^\s()\-]+)\(([^()]+)\)/g, (match, prefix, inner) => {
    if (/\s+|\b(?:OR|or)\b/i.test(inner)) {
      return `${prefix} (${inner})`
    }
    return match
  })

  // 4. 半角括号平衡自愈 (仅针对半角分组括号)
  let balanced = "", open = 0
  for (const ch of q) {
    if (ch === "(") { open++; balanced += ch }
    else if (ch === ")") { if (open > 0) { open--; balanced += ch } }
    else balanced += ch
  }
  if (open > 0) balanced += ")".repeat(open)

  // 5. 前置复合排除括号自动平铺展开（例：-(C D) -> -C -D，-(A OR B) -> -A -B）
  // 保护标签内的 / 与 +，只用布尔词和空格拆分子项
  if (balanced.includes("(") && (balanced.includes("-") || /not/i.test(balanced))) {
    balanced = balanced.replace(/(^|\s)(?:-|not\s*)\(([^()]+)\)/gi, (_, p, inner) => {
      const terms = inner.replace(/\b(?:OR|and)\b/gi, " ").trim().split(/\s+/).filter(Boolean)
      return terms.length ? `${p}${terms.map((t: string) => `-${t.replace(/^-+/, "")}`).join(" ")}` : (p ? p.trimEnd() : "")
    })
  }

  // 5.5 纯 AND 冗余括号脱壳：独立存在（前置空格或行首）且内部不含 OR 的括号（如 (B C)）自动剥离括号，净化检索式
  balanced = balanced.replace(/(^|\s)\(([^()]+)\)/g, (match, prefix, inner) => {
    if (/\bOR\b/.test(inner)) return match
    return `${prefix}${inner.trim()}`
  })

  // 6. 规范化相邻括号间隙、空格与未括号化的 OR 链安全包裹
  balanced = balanced.replace(/\(\s*\)/g, " ")
  balanced = balanced.replace(/\)\s*\(/g, ") (")
  balanced = balanced.replace(/\s+/g, " ").trim()
  balanced = wrapUnparenthesizedOrChains(balanced)

  return balanced.replace(/\s+/g, " ").trim()
}

export const BOOKMARK_TIERS = [300, 500, 1000, 5000, 10000, 20000, 30000, 50000, 100000] as const

/**
 * 从搜索词中彻底清洗现有的 users入り 过滤语法（兼容布尔 OR 括号复合语法及单一标签）
 */
export function stripBookmarkFilterFromWord(word: string): string {
  return word
    .replace(/\s*\(\s*\d+users入り(?:\s+OR\s+\d+users入り)*\s*\)/gi, "")
    .replace(/\s*\d+users入り/gi, "")
    .trim()
}

/**
 * 依据目标最低收藏数，组装多梯度布尔 OR 语法表达式
 * 例如输入 5000，拼装为：(5000users入り OR 10000users入り OR 20000users入り OR 30000users入り OR 50000users入り OR 100000users入り)
 * 实现数学意义上的「>= 最低收藏数」检索，杜绝因高赞作品仅打高阶标签而漏搜
 */
export function buildBookmarkFilterWord(word: string, threshold?: number): string {
  const cleanWord = stripBookmarkFilterFromWord(word)
  if (!threshold || threshold <= 0) {
    return cleanWord
  }

  const higherTiers = BOOKMARK_TIERS.filter((tier) => tier >= threshold)
  if (higherTiers.length === 0) {
    return cleanWord ? `${cleanWord} ${threshold}users入り` : `${threshold}users入り`
  }

  let bookmarkExpr: string
  if (higherTiers.length === 1) {
    bookmarkExpr = `${higherTiers[0]}users入り`
  } else {
    bookmarkExpr = `(${higherTiers.map((t) => `${t}users入り`).join(" OR ")})`
  }

  return cleanWord ? `${cleanWord} ${bookmarkExpr}` : bookmarkExpr
}

export async function searchIllustrations(
  options: SearchOptions,
  accessToken: string
): Promise<PixivPage<PixivIllustration>> {
  let target = options.target
  let word = compileSearchQuery(options.word)
  if (options.bookmarkThreshold && options.bookmarkThreshold > 0) {
    word = buildBookmarkFilterWord(word, options.bookmarkThreshold)
    if (target === "exact_match_for_tags") {
      target = "partial_match_for_tags"
    }
  }
  const query: Record<string, string> = {
    filter: "for_ios",
    merge_plain_keyword_results: "true",
    search_target: target,
    sort: options.sort,
    word,
  }
  if (options.aiFilter != null) {
    query["search_ai_type"] = String(options.aiFilter)
  }
  if (options.startDate) query["start_date"] = options.startDate
  if (options.endDate) query["end_date"] = options.endDate
  const json = await apiGet<PixivIllustListResponse>("/v1/search/illust", query, accessToken)
  return { items: json?.illusts ?? [], nextURL: json?.next_url ?? null }
}

export async function searchAutocomplete(
  word: string,
  accessToken: string
): Promise<PixivAutocompleteTag[]> {
  const json = await apiGet<PixivAutocompleteResponse>(
    "/v2/search/autocomplete",
    { merge_plain_keyword_results: "true", word },
    accessToken
  )
  if (Array.isArray(json?.tags) && json.tags.length > 0) {
    return json.tags
  }
  if (Array.isArray(json?.search_auto_complete_keywords)) {
    return json.search_auto_complete_keywords.map((name) => ({ name }))
  }
  return json?.tags ?? []
}

export async function searchUsers(
  word: string,
  accessToken: string
): Promise<PixivPage<PixivUserPreview>> {
  const json = await apiGet<PixivUserPreviewListResponse>(
    "/v1/search/user",
    { filter: "for_ios", word },
    accessToken
  )
  return { items: json?.user_previews ?? [], nextURL: json?.next_url ?? null }
}

export async function trendingTags(
  accessToken: string
): Promise<PixivTrendingTag[]> {
  const json = await apiGet<PixivTrendingTagsResponse>(
    "/v1/trending-tags/illust",
    { filter: "for_ios" },
    accessToken
  )
  return json?.trend_tags ?? []
}

export async function trendingNovelTags(
  accessToken: string
): Promise<PixivTrendingTag[]> {
  const json = await apiGet<PixivTrendingTagsResponse>(
    "/v1/trending-tags/novel",
    { filter: "for_ios" },
    accessToken
  )
  return json?.trend_tags ?? []
}

export async function recommendedUsers(
  accessToken: string
): Promise<PixivPage<PixivUserPreview>> {
  const json = await apiGet<PixivUserPreviewListResponse>(
    "/v1/user/recommended",
    { filter: "for_ios" },
    accessToken
  )
  return { items: json?.user_previews ?? [], nextURL: json?.next_url ?? null }
}

export async function userRelated(
  seedUserID: number,
  accessToken: string
): Promise<PixivPage<PixivUserPreview>> {
  const json = await apiGet<PixivUserPreviewListResponse>(
    "/v1/user/related",
    { filter: "for_ios", seed_user_id: String(seedUserID) },
    accessToken
  )
  return { items: json?.user_previews ?? [], nextURL: json?.next_url ?? null }
}

// ---------- 作品详情 ----------

export async function illustrationDetail(
  id: number,
  accessToken: string
): Promise<PixivIllustration> {
  const json = await apiGet<PixivIllustDetailResponse>(
    "/v1/illust/detail",
    { illust_id: String(id) },
    accessToken
  )
  if (!json?.illust) throw new PixivError(404, "作品不存在")
  return json.illust
}

export async function relatedIllustrations(
  id: number,
  accessToken: string
): Promise<PixivPage<PixivIllustration>> {
  const json = await apiGet<PixivIllustListResponse>(
    "/v2/illust/related",
    { illust_id: String(id) },
    accessToken
  )
  return { items: json?.illusts ?? [], nextURL: json?.next_url ?? null }
}

export async function illustrationSeries(
  id: number,
  accessToken: string
): Promise<PixivIllustrationSeriesResponse> {
  const json = await apiGet<PixivIllustrationSeriesResponse>(
    "/v1/illust/series",
    { illust_series_id: String(id) },
    accessToken
  )
  return json
}

export async function nextIllustrationSeries(
  nextURL: string,
  accessToken: string
): Promise<PixivIllustrationSeriesResponse> {
  return await apiGetAbsolute<PixivIllustrationSeriesResponse>(nextURL, accessToken)
}
export async function novelSeries(
  id: number,
  accessToken: string
): Promise<PixivNovelSeriesResponse> {
  const json = await apiGet<PixivNovelSeriesResponse>(
    "/v2/novel/series",
    { series_id: String(id) },
    accessToken
  )
  return json
}
export async function nextNovelSeries(
  nextURL: string,
  accessToken: string
): Promise<PixivNovelSeriesResponse> {
  return await apiGetAbsolute<PixivNovelSeriesResponse>(nextURL, accessToken)
}
export async function comments(
  illustID: number,
  accessToken: string
): Promise<PixivPage<PixivComment>> {
  const json = await apiGet<PixivCommentsResponse>(
    "/v3/illust/comments",
    { illust_id: String(illustID) },
    accessToken
  )
  return { items: json?.comments ?? [], nextURL: json?.next_url ?? null }
}

export async function commentReplies(
  commentID: number,
  accessToken: string
): Promise<PixivPage<PixivComment>> {
  const json = await apiGet<PixivCommentsResponse>(
    "/v2/illust/comment/replies",
    { comment_id: String(commentID) },
    accessToken
  )
  return { items: json?.comments ?? [], nextURL: json?.next_url ?? null }
}

export async function postComment(
  illustID: number,
  comment: string,
  parentCommentID: number | null,
  accessToken: string,
  stampID?: number | null
): Promise<void> {
  const form: Record<string, string> = {
    illust_id: String(illustID),
  }
  if (comment) {
    form["comment"] = comment
  }
  if (stampID != null) {
    form["stamp_id"] = String(stampID)
  }
  if (parentCommentID != null) {
    form["parent_comment_id"] = String(parentCommentID)
  }
  await apiPost("/v1/illust/comment/add", form, accessToken)
}

// ---------- 用户 ----------

function getWebOrigin(): string {
  return getWebBaseUrl()
}

function getAllowedWebOrigins(): string[] {
  const current = getWebBaseUrl()
  const list = [DEFAULT_WEB_BASE_URL, "https://pixiv.net"]
  try {
    const origin = new URL(current).origin
    if (!list.includes(origin)) list.push(origin)
  } catch {}
  return list
}

const WEB_USER_AGENT =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/26.6"

export function getWebHeaders(referer: string): Record<string, string> {
  const headers: Record<string, string> = {
    "User-Agent": WEB_USER_AGENT,
    Referer: referer,
    "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
  }
  const cookie = session.webCookie
  if (cookie) {
    headers["Cookie"] = cookie
  }
  return headers
}

const WEB_DESKTOP_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15"

const WEB_CSRF_TTL_MS = 15 * 60 * 1000
let cachedWebCsrf: { cookie: string; token: string; fetchedAt: number } | null = null

export function clearWebCsrfTokenCache(): void {
  cachedWebCsrf = null
}

function extractCsrfTokenFromHtml(html: string): string | null {
  if (!html) return null
  // 1. 桌面页 <meta name="global-data" id="meta-global-data" content="{&quot;token&quot;:&quot;...&quot;...}">
  const metaEncoded = html.match(/&quot;token&quot;\s*:\s*&quot;([a-zA-Z0-9_-]{16,128})&quot;/)
  if (metaEncoded?.[1]) return metaEncoded[1]
  // 2. 转义 JSON 中的 \"token\":\"...\"（Next.js / RSC payload）
  const escapedToken = html.match(/\\"token\\"\s*:\s*\\"([a-zA-Z0-9_-]{16,128})\\"/)
  if (escapedToken?.[1]) return escapedToken[1]
  // 3. 非转义 JSON 中的 "token":"..."
  const jsonToken = html.match(/"token"\s*:\s*"([a-zA-Z0-9_-]{16,128})"/)
  if (jsonToken?.[1]) return jsonToken[1]
  // 4. 兼容旧版页面 pixiv.context.token = "..."
  const legacyToken = html.match(/pixiv\.context\.token\s*=\s*["']([a-zA-Z0-9_-]{16,128})["']/)
  if (legacyToken?.[1]) return legacyToken[1]
  return null
}

/**
 * 提取并缓存 Pixiv 网页版写接口所需的 x-csrf-token（强依赖有效 session.webCookie）
 */
export async function fetchWebCsrfToken(forceRefresh = false): Promise<string | null> {
  const cookie = session.webCookie?.trim()
  if (!cookie) {
    console.log("[WebBookmark] fetchWebCsrfToken: no webCookie")
    return null
  }
  if (
    !forceRefresh &&
    cachedWebCsrf &&
    cachedWebCsrf.cookie === cookie &&
    Date.now() - cachedWebCsrf.fetchedAt < WEB_CSRF_TTL_MS
  ) {
    return cachedWebCsrf.token
  }

  const origin = getWebOrigin()
  const uid = session.userID
  const candidateUrls = uid
    ? [`${origin}/users/${uid}/bookmarks/artworks`, `${origin}/`]
    : [`${origin}/bookmark.php`, `${origin}/`]

  for (const pageUrl of candidateUrls) {
    try {
      const html = await apiGetPublicText(
        pageUrl,
        getAllowedWebOrigins(),
        "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        {
          ...getWebHeaders(`${origin}/`),
          "User-Agent": WEB_DESKTOP_USER_AGENT,
        }
      )
      const token = extractCsrfTokenFromHtml(html)
      if (token) {
        cachedWebCsrf = { cookie, token, fetchedAt: Date.now() }
        return token
      }
      console.log(
        "[WebBookmark] fetchWebCsrfToken miss:",
        pageUrl,
        "htmlLen:",
        html.length,
        "hasGlobalData:",
        html.includes("global-data"),
        "hasTokenWord:",
        html.includes("token")
      )
    } catch (err: any) {
      console.log("[WebBookmark] fetchWebCsrfToken failed:", pageUrl, err?.status, err?.message ?? err)
    }
  }
  return null
}

/**
 * 按当前列表位置索引区间，通过 Web 收藏列表接口精准解析选中作品的 bookmarkId 映射（适配上万条收藏）。
 * 仅在已同步 Web Cookie 时执行；未命中或 Cookie 失效时返回空 Map 或部分映射，供上层自动回退 App API。
 */
export async function resolveWebBookmarkIds(params: {
  userID: number
  kind: "illustration" | "novel"
  restrict: Visibility
  tag?: string | null
  targetIds: ReadonlyArray<number>
  indexHints?: ReadonlyArray<number>
}): Promise<Map<number, string>> {
  const result = new Map<number, string>()
  const cookie = session.webCookie?.trim()
  if (!cookie || params.targetIds.length === 0) return result

  const targetSet = new Set(params.targetIds)
  const origin = getWebOrigin()
  const domain = params.kind === "novel" ? "novels" : "illusts"
  const rest = params.restrict === "private" ? "hide" : "show"
  const tagParam = encodeURIComponent(params.tag ?? "")
  const referer = `${origin}/users/${params.userID}/bookmarks/${params.kind === "novel" ? "novels" : "artworks"}`

  const validHints = (params.indexHints ?? []).filter((n) => Number.isFinite(n) && n >= 0)
  const minIdx = validHints.length > 0 ? Math.min(...validHints) : 0
  const maxIdx = validHints.length > 0 ? Math.max(...validHints) : 47

  // Pixiv 网页收藏接口单页标准上限为 48；从 minIdx 前留 8 条缓冲，按 48 条每窗扫描覆盖至 maxIdx + 16
  const startOffset = Math.max(0, minIdx - 8)
  const endOffset = maxIdx + 16
  const pageLimit = 48
  const maxWindows = 6
  let offset = startOffset

  for (let w = 0; w < maxWindows && result.size < targetSet.size; w++) {
    const url = `${origin}/ajax/user/${params.userID}/${domain}/bookmarks?tag=${tagParam}&offset=${offset}&limit=${pageLimit}&rest=${rest}&lang=zh`

    try {
      const json = await apiGetPublicJson<{
        error: boolean
        message?: string
        body?: { works?: Array<{ id?: string | number; bookmarkData?: { id?: string | number } | null }> }
      }>(url, getAllowedWebOrigins(), {
        ...getWebHeaders(referer),
        "User-Agent": WEB_DESKTOP_USER_AGENT,
      })

      if (json?.error !== false) {
        console.log("[WebBookmark] resolveWebBookmarkIds api error:", json?.message ?? "unknown", "offset:", offset)
        break
      }

      const works = Array.isArray(json.body?.works) ? json.body.works : []
      for (const work of works) {
        const wid = Number(work?.id)
        const bid = work?.bookmarkData?.id != null ? String(work.bookmarkData.id).trim() : ""
        if (wid > 0 && bid && targetSet.has(wid)) {
          result.set(wid, bid)
        }
      }

      if (works.length < pageLimit) break
      offset += works.length
      if (offset > endOffset + pageLimit) break
    } catch (err: any) {
      console.log("[WebBookmark] resolveWebBookmarkIds failed:", err?.status, err?.message ?? err)
      break
    }
  }

  return result
}

const WEB_BATCH_CHUNK_SIZE = 50

async function postWebBookmarkBatch(params: {
  kind: "illustration" | "novel"
  action: "add_tags" | "remove_tags" | "edit_restrict" | "remove"
  buildPayload: (chunkIds: string[]) => Record<string, unknown>
  bookmarkIds: ReadonlyArray<string>
}): Promise<boolean> {
  const cleanIds = params.bookmarkIds.map((id) => id.trim()).filter(Boolean)
  if (cleanIds.length === 0) return true

  const origin = getWebOrigin()
  const uid = session.userID
  const domain = params.kind === "novel" ? "novels" : "illusts"
  const url = `${origin}/ajax/${domain}/bookmarks/${params.action}`
  const referer = uid
    ? `${origin}/users/${uid}/bookmarks/${params.kind === "novel" ? "novels" : "artworks"}`
    : `${origin}/bookmark.php`

  let csrfToken = await fetchWebCsrfToken(false)
  if (!csrfToken) return false

  for (let i = 0; i < cleanIds.length; i += WEB_BATCH_CHUNK_SIZE) {
    const chunk = cleanIds.slice(i, i + WEB_BATCH_CHUNK_SIZE)
    const payload = params.buildPayload(chunk)

    const sendWithToken = async (token: string) =>
      apiPostWebJson(url, payload, getAllowedWebOrigins(), {
        ...getWebHeaders(referer),
        "User-Agent": WEB_DESKTOP_USER_AGENT,
        Origin: origin,
        "x-csrf-token": token,
      })

    try {
      await sendWithToken(csrfToken)
    } catch (err: any) {
      // 若可能是 CSRF Token 过期导致 400/403，清缓存重取一次 Token 后重试本批次
      if (err instanceof PixivError && (err.status === 400 || err.status === 403)) {
        const refreshed = await fetchWebCsrfToken(true)
        if (refreshed && refreshed !== csrfToken) {
          csrfToken = refreshed
          await sendWithToken(csrfToken)
          continue
        }
      }
      throw err
    }
  }

  return true
}

/** Pixiv 网页版批量追加多个标签：POST /ajax/{illusts|novels}/bookmarks/add_tags */
export async function webAddBookmarkTags(
  kind: "illustration" | "novel",
  bookmarkIds: ReadonlyArray<string>,
  tags: ReadonlyArray<string>
): Promise<boolean> {
  const cleanTags = tags.map((t) => t.trim()).filter(Boolean).slice(0, 10)
  if (cleanTags.length === 0) return true
  return postWebBookmarkBatch({
    kind,
    action: "add_tags",
    bookmarkIds,
    buildPayload: (chunkIds) => ({ tags: cleanTags, bookmarkIds: chunkIds }),
  })
}

/** Pixiv 网页版批量移除指定标签：POST /ajax/{illusts|novels}/bookmarks/remove_tags */
export async function webRemoveBookmarkTags(
  kind: "illustration" | "novel",
  bookmarkIds: ReadonlyArray<string>,
  removeTags: ReadonlyArray<string>
): Promise<boolean> {
  const cleanTags = removeTags.map((t) => t.trim()).filter(Boolean)
  if (cleanTags.length === 0) return true
  return postWebBookmarkBatch({
    kind,
    action: "remove_tags",
    bookmarkIds,
    buildPayload: (chunkIds) => ({ removeTags: cleanTags, bookmarkIds: chunkIds }),
  })
}

/** Pixiv 网页版批量切换公开/私密：POST /ajax/{illusts|novels}/bookmarks/edit_restrict */
export async function webEditBookmarkRestrict(
  kind: "illustration" | "novel",
  bookmarkIds: ReadonlyArray<string>,
  restrict: Visibility
): Promise<boolean> {
  return postWebBookmarkBatch({
    kind,
    action: "edit_restrict",
    bookmarkIds,
    buildPayload: (chunkIds) => ({ bookmarkIds: chunkIds, bookmarkRestrict: restrict }),
  })
}

/** Pixiv 网页版批量取消收藏：POST /ajax/{illusts|novels}/bookmarks/remove */
export async function webRemoveBookmarks(
  kind: "illustration" | "novel",
  bookmarkIds: ReadonlyArray<string>
): Promise<boolean> {
  return postWebBookmarkBatch({
    kind,
    action: "remove",
    bookmarkIds,
    buildPayload: (chunkIds) => ({ bookmarkIds: chunkIds }),
  })
}

export { isPixivCookieDomain, clearPixivWebCookies }

export async function syncWebCookies(): Promise<boolean> {
  const webView = new WebViewController()
  try {
    const allCookies = await webView.getAllCookies()
    const pixivCookies = allCookies.filter((c) => isPixivCookieDomain(c.domain))
    const rawTargetCookies =
      pixivCookies.length > 0
        ? pixivCookies
        : await webView.getCookies("https://www.pixiv.net")
    const targetCookies = rawTargetCookies.filter((c) => isPixivCookieDomain(c.domain))
    if (targetCookies && targetCookies.length > 0) {
      const cookieMap = new Map<string, string>()
      for (const c of targetCookies) {
        if (c.name && c.value) {
          cookieMap.set(c.name, c.value)
        }
      }
      const cookieStr = Array.from(cookieMap.entries())
        .map(([name, val]) => `${name}=${val}`)
        .join("; ")
      session.updateWebCookie(cookieStr)
      clearWebCsrfTokenCache()
      return true
    }
    return false
  } catch (e) {
    console.log("syncWebCookies error:", e)
    return false
  } finally {
    webView.dispose()
  }
}

export async function fetchWebUserDetail(
  userID: number
): Promise<PixivWebUserDetail | null> {
  const origin = getWebOrigin()
  const url = `${origin}/ajax/user/${userID}?full=1`
  try {
    const json = await apiGetPublicJson<{ error: boolean; body?: PixivWebUserDetail }>(
      url,
      getAllowedWebOrigins(),
      getWebHeaders(`${origin}/users/${userID}`)
    )
    if (json?.error === false && json?.body) {
      return json.body as PixivWebUserDetail
    }
    return null
  } catch (error) {
    console.log("fetchWebUserDetail error:", error)
    return null
  }
}

export interface WebIllustWorkItem {
  id: string | number
  title: string
  illustType?: number
  xRestrict?: number
  restrict?: number
  sl?: number
  url: string
  description?: string
  tags?: string[]
  userId: string | number
  userName: string
  width?: number
  height?: number
  pageCount?: number
  bookmarkData?: unknown
  bookmarkCount?: number
  createDate?: string
  aiType?: number
  profileImageUrl?: string
}

export interface WebNovelWorkItem {
  id: string | number
  title: string
  genre?: string
  xRestrict?: number
  restrict?: number
  url: string
  tags?: string[]
  userId: string | number
  userName: string
  profileImageUrl?: string
  textCount?: number
  wordCount?: number
  readingTime?: number
  description?: string
  bookmarkData?: unknown
  bookmarkCount?: number
  createDate?: string
  aiType?: number
  seriesId?: string | number
  seriesTitle?: string
  seriesContentOrder?: number
}

function mapWebIllustToPixivIllustration(item: WebIllustWorkItem): PixivIllustration {
  const square = item.url || ""
  const medium = square.includes("img-master")
    ? square.replace("/c/250x250_80_a2/img-master/", "/c/540x540_70/img-master/").replace("_square1200.", "_master1200.")
    : square.includes("custom-thumb")
      ? square.replace("/c/250x250_80_a2/custom-thumb/", "/c/540x540_70/custom-thumb/").replace("_custom1200.", "_master1200.")
      : square
  const large = square.includes("img-master")
    ? square.replace("/c/250x250_80_a2/img-master/", "/c/600x1200_90/img-master/").replace("_square1200.", "_master1200.")
    : square.includes("custom-thumb")
      ? square.replace("/c/250x250_80_a2/custom-thumb/", "/c/600x1200_90/custom-thumb/").replace("_custom1200.", "_master1200.")
      : square

  return {
    id: Number(item.id),
    title: item.title || "",
    type: item.illustType === 1 ? "manga" : item.illustType === 2 ? "ugoira" : "illust",
    image_urls: {
      square_medium: square,
      medium,
      large,
    },
    caption: item.description || "",
    user: {
      id: Number(item.userId),
      name: item.userName || "",
      account: item.userName || "",
      profile_image_urls: {
        medium: item.profileImageUrl || "",
      },
      is_followed: false,
    },
    tags: (item.tags || []).map((t) => ({ name: t, translated_name: null })),
    create_date: item.createDate || new Date().toISOString(),
    page_count: item.pageCount || 1,
    width: item.width || 0,
    height: item.height || 0,
    x_restrict: item.xRestrict || 0,
    series: null,
    total_view: 0,
    total_bookmarks: item.bookmarkCount || 0,
    is_bookmarked: item.bookmarkData != null,
    is_muted: false,
    illust_ai_type: item.aiType || 0,
    total_comments: 0,
    comment_access_control: 0,
    meta_pages: [],
  }
}

function mapWebNovelToPixivNovel(item: WebNovelWorkItem): PixivNovel {
  return {
    id: Number(item.id),
    title: item.title || "",
    caption: item.description || "",
    user: {
      id: Number(item.userId),
      name: item.userName || "",
      account: item.userName || "",
      profile_image_urls: {
        medium: item.profileImageUrl || "",
      },
      is_followed: false,
    },
    tags: (item.tags || []).map((t) => ({ name: t, translated_name: null })),
    create_date: item.createDate || new Date().toISOString(),
    page_count: 1,
    x_restrict: item.xRestrict || 0,
    total_view: 0,
    total_bookmarks: item.bookmarkCount || 0,
    is_bookmarked: item.bookmarkData != null,
    is_muted: false,
    novel_ai_type: item.aiType || 0,
    total_comments: 0,
    text_length: item.textCount || item.wordCount || 0,
    visible: true,
    series: item.seriesId
      ? {
          id: Number(item.seriesId),
          title: item.seriesTitle || "",
        }
      : null,
    image_urls: {
      square_medium: item.url || "",
      medium: item.url || "",
      large: item.url || "",
    },
  }
}

/**
 * 用户主页作品标签：只用网页桌面端点。
 * 实测：touch (`/touch/ajax/user/illusts`) 的 body.tags 只有 {tag, tag_translation}，
 * **没有 cnt**，无法满足「计数上屏」口径，故弃用；桌面端点返回
 * {tag, tag_translation, tag_yomigana, cnt}，与收藏标签同源同口径。
 */
export async function fetchUserWorkTags(
  userID: number,
  kind: "illust" | "manga" | "novel",
  limit = 20
): Promise<PixivWebUserTag[]> {
  const origin = getWebOrigin()
  const path = kind === "illust" ? "illusts" : kind === "manga" ? "manga" : "novels"
  const url = `${origin}/ajax/user/${userID}/${path}/tags?lang=zh`
  try {
    const json = await apiGetPublicJson<{ error: boolean; body?: PixivWebUserTag[] }>(
      url,
      getAllowedWebOrigins(),
      getWebHeaders(`${origin}/users/${userID}`)
    )
    if (json?.error === false && Array.isArray(json.body)) {
      return [...json.body]
        .sort((a, b) => (b.cnt ?? 0) - (a.cnt ?? 0))
        .slice(0, limit)
    }
    return []
  } catch (error) {
    console.log("fetchUserWorkTags error:", error)
    return []
  }
}

type RawWebBookmarkTag = Record<string, unknown>

function normalizeWebBookmarkTags(
  raw: Array<Record<string, unknown>> | undefined | null,
  limit = 0
): PixivWebUserTag[] {
  const dedup = new Map<string, number>()
  for (const item of raw ?? []) {
    if (!item) continue
    const tag =
      typeof item.tag === "string" && item.tag
        ? item.tag
        : typeof item.name === "string" && item.name
        ? item.name
        : ""
    if (!tag || tag === "未分類" || tag === "未分类") continue
    const cnt =
      typeof item.cnt === "number" ? item.cnt : typeof item.count === "number" ? item.count : 0
    const prev = dedup.get(tag)
    if (prev === undefined || cnt > prev) dedup.set(tag, cnt)
  }
  const sorted = Array.from(dedup.entries())
    .map(([tag, cnt]) => ({ tag, cnt }))
    .sort((a, b) => b.cnt - a.cnt)
  return limit > 0 ? sorted.slice(0, limit) : sorted
}

/**
 * 收藏分类标签唯一数据源：网页桌面端点（touch 无对应端点，App API 口径不一致已弃用）。
 * 响应 body.public / body.private 分列，原样返回两组；无网页登录态时返回 null。
 */
async function fetchWebBookmarkTagGroups(
  userID: number,
  kind: "illust" | "novel"
): Promise<{ public: RawWebBookmarkTag[]; private: RawWebBookmarkTag[] } | null> {
  if (!session.webCookie) return null
  const origin = getWebOrigin()
  const path = kind === "illust" ? "illusts" : "novels"
  const url = `${origin}/ajax/user/${userID}/${path}/bookmark/tags?lang=zh`
  try {
    const json = await apiGetPublicJson<{
      error: boolean
      body?: { public?: RawWebBookmarkTag[]; private?: RawWebBookmarkTag[] } | RawWebBookmarkTag[]
    }>(url, getAllowedWebOrigins(), getWebHeaders(`${origin}/users/${userID}/bookmarks/artworks`))
    if (json?.error !== false || !json.body) return null
    const body: any = json.body
    if (Array.isArray(body)) return { public: body, private: [] }
    return {
      public: Array.isArray(body.public) ? body.public : [],
      private: Array.isArray(body.private) ? body.private : [],
    }
  } catch (error) {
    console.log("fetchWebBookmarkTagGroups error:", error)
    return null
  }
}

/**
 * 收藏分类标签（网页口径：剔除「未分類」、按 cnt 降序）。
 * scope 默认 all = 公开 + 私密合并去重；limit <= 0 表示不截断。
 */
export async function fetchUserBookmarkTags(
  userID: number,
  kind: "illust" | "novel",
  limit = 20,
  scope: "public" | "private" | "all" = "all"
): Promise<PixivWebUserTag[]> {
  const groups = await fetchWebBookmarkTagGroups(userID, kind)
  if (!groups) return []
  const raw =
    scope === "public"
      ? groups.public
      : scope === "private"
      ? groups.private
      : [...groups.public, ...groups.private]
  return normalizeWebBookmarkTags(raw, limit)
}

export async function fetchUserTagFilteredWorks(
  userID: number,
  kind: "illust" | "manga",
  tag: string,
  offset = 0,
  limit = 48
): Promise<PixivPage<PixivIllustration>> {
  const origin = getWebOrigin()
  const path = kind === "illust" ? "illusts" : "manga"
  const url = `${origin}/ajax/user/${userID}/${path}/tag?tag=${encodeURIComponent(tag)}&offset=${offset}&limit=${limit}&sensitiveFilterMode=userSetting&lang=zh`
  try {
    const json = await apiGetPublicJson<{
      error: boolean
      body?: { works: WebIllustWorkItem[]; total: number }
    }>(
      url,
      getAllowedWebOrigins(),
      getWebHeaders(`${origin}/users/${userID}`)
    )
    if (json?.error === false && json.body && Array.isArray(json.body.works)) {
      const works = json.body.works.map(mapWebIllustToPixivIllustration)
      const total = json.body.total ?? 0
      const nextOffset = offset + works.length
      const nextURL =
        nextOffset < total && works.length > 0
          ? `web-tag://${kind}/${userID}?tag=${encodeURIComponent(tag)}&offset=${nextOffset}&limit=${limit}`
          : null
      return { items: works, nextURL }
    }
    return { items: [], nextURL: null }
  } catch (error) {
    console.log("fetchUserTagFilteredWorks error:", error)
    return { items: [], nextURL: null }
  }
}

export async function fetchUserTagFilteredNovels(
  userID: number,
  tag: string,
  offset = 0,
  limit = 24
): Promise<PixivPage<PixivNovel>> {
  const origin = getWebOrigin()
  const url = `${origin}/ajax/user/${userID}/novels/tag?tag=${encodeURIComponent(tag)}&offset=${offset}&limit=${limit}&sensitiveFilterMode=userSetting&lang=zh`
  try {
    const json = await apiGetPublicJson<{
      error: boolean
      body?: { works: WebNovelWorkItem[]; total: number }
    }>(
      url,
      getAllowedWebOrigins(),
      getWebHeaders(`${origin}/users/${userID}`)
    )
    if (json?.error === false && json.body && Array.isArray(json.body.works)) {
      const works = json.body.works.map(mapWebNovelToPixivNovel)
      const total = json.body.total ?? 0
      const nextOffset = offset + works.length
      const nextURL =
        nextOffset < total && works.length > 0
          ? `web-tag://novel/${userID}?tag=${encodeURIComponent(tag)}&offset=${nextOffset}&limit=${limit}`
          : null
      return { items: works, nextURL }
    }
    return { items: [], nextURL: null }
  } catch (error) {
    console.log("fetchUserTagFilteredNovels error:", error)
    return { items: [], nextURL: null }
  }
}

export async function fetchTagFilteredWorksByUrl(
  nextURL: string
): Promise<PixivPage<PixivIllustration>> {
  try {
    const parsed = new URL(nextURL)
    const kind = parsed.hostname as "illust" | "manga"
    const userID = Number(parsed.pathname.replace(/^\//, ""))
    const tag = parsed.searchParams.get("tag") || ""
    const offset = Number(parsed.searchParams.get("offset") || "0")
    const limit = Number(parsed.searchParams.get("limit") || "48")
    return fetchUserTagFilteredWorks(userID, kind, tag, offset, limit)
  } catch (e) {
    console.log("fetchTagFilteredWorksByUrl error:", e)
    return { items: [], nextURL: null }
  }
}

export async function fetchTagFilteredNovelsByUrl(
  nextURL: string
): Promise<PixivPage<PixivNovel>> {
  try {
    const parsed = new URL(nextURL)
    const userID = Number(parsed.pathname.replace(/^\//, ""))
    const tag = parsed.searchParams.get("tag") || ""
    const offset = Number(parsed.searchParams.get("offset") || "0")
    const limit = Number(parsed.searchParams.get("limit") || "24")
    return fetchUserTagFilteredNovels(userID, tag, offset, limit)
  } catch (e) {
    console.log("fetchTagFilteredNovelsByUrl error:", e)
    return { items: [], nextURL: null }
  }
}

export async function userDetail(
  id: number,
  accessToken: string
): Promise<PixivUserDetail> {
  const json = await apiGet<PixivUserDetail>(
    "/v1/user/detail",
    { user_id: String(id) },
    accessToken
  )
  return json
}

export async function userWorks(
  id: number,
  type: "illust" | "manga",
  accessToken: string
): Promise<PixivPage<PixivIllustration>> {
  const json = await apiGet<PixivIllustListResponse>(
    "/v1/user/illusts",
    { user_id: String(id), type },
    accessToken
  )
  return { items: json?.illusts ?? [], nextURL: json?.next_url ?? null }
}

export async function userNovels(
  id: number,
  accessToken: string
): Promise<PixivPage<PixivNovel>> {
  const json = await apiGet<PixivNovelListResponse>(
    "/v1/user/novels",
    { user_id: String(id) },
    accessToken
  )
  return { items: json?.novels ?? [], nextURL: json?.next_url ?? null }
}

export async function userNovelBookmarks(
  id: number,
  restrict: Visibility,
  tag: string | null,
  accessToken: string
): Promise<PixivPage<PixivNovel>> {
  const query: Record<string, string> = { user_id: String(id), restrict }
  if (tag) query["tag"] = tag
  const json = await apiGet<PixivNovelListResponse>(
    "/v1/user/bookmarks/novel",
    query,
    accessToken
  )
  return { items: json?.novels ?? [], nextURL: json?.next_url ?? null }
}

export async function userBookmarks(
  id: number,
  restrict: Visibility,
  accessToken: string,
  tag?: string | null
): Promise<PixivPage<PixivIllustration>> {
  const query: Record<string, string> = { user_id: String(id), restrict }
  if (tag) query["tag"] = tag
  const json = await apiGet<PixivIllustListResponse>("/v1/user/bookmarks/illust", query, accessToken)
  return { items: json?.illusts ?? [], nextURL: json?.next_url ?? null }
}

export async function userConnections(
  userID: number,
  kind: UserConnectionKind,
  restrict: Visibility,
  accessToken: string
): Promise<PixivPage<PixivUserPreview>> {
  const path = kind === "following" ? "/v1/user/following" : "/v1/user/follower"
  const json = await apiGet<PixivUserPreviewListResponse>(
    path,
    { user_id: String(userID), restrict },
    accessToken
  )
  return { items: json?.user_previews ?? [], nextURL: json?.next_url ?? null }
}

export async function myPixivUsers(
  userID: number,
  accessToken: string
): Promise<PixivPage<PixivUserPreview>> {
  const json = await apiGet<PixivUserPreviewListResponse>(
    "/v1/user/mypixiv",
    { user_id: String(userID) },
    accessToken
  )
  return { items: json?.user_previews ?? [], nextURL: json?.next_url ?? null }
}

export async function followDetail(
  userID: number,
  accessToken: string
): Promise<PixivFollowDetail> {
  const json = await apiGet<PixivFollowDetailResponse>(
    "/v1/user/follow/detail",
    { user_id: String(userID) },
    accessToken
  )
  const detail = json?.follow_detail ?? { is_followed: false }
  if (detail.is_followed) {
    notifyUserFollowChanged(userID, true, detail.restrict ?? "public")
  } else {
    notifyUserFollowChanged(userID, false)
  }
  return detail
}

export async function followUser(
  userID: number,
  restrict: Visibility,
  accessToken: string
): Promise<void> {
  await apiPost(
    "/v1/user/follow/add",
    { user_id: String(userID), restrict },
    accessToken
  )
  notifyUserFollowChanged(userID, true, restrict)
}

export async function unfollowUser(
  userID: number,
  accessToken: string
): Promise<void> {
  await apiPost(
    "/v1/user/follow/delete",
    { user_id: String(userID) },
    accessToken
  )
  notifyUserFollowChanged(userID, false)
}

export async function editAIShowSettings(
  showAI: boolean,
  accessToken: string
): Promise<any> {
  return apiPost(
    "/v1/user/ai-show-settings/edit",
    { show_ai: showAI ? "true" : "false" },
    accessToken
  )
}

// ---------- 关注标签 ----------

export async function followTag(
  tagName: string,
  restrict: Visibility,
  accessToken: string
): Promise<void> {
  await apiPost(
    "/v1/tag/follow",
    { tag_name: tagName, restrict },
    accessToken
  )
}

export async function unfollowTag(
  tagName: string,
  accessToken: string
): Promise<void> {
  await apiPost("/v1/tag/unfollow", { tag_name: tagName }, accessToken)
}

// ---------- Ugoira ----------

export async function ugoiraMetadata(
  id: number,
  accessToken: string
): Promise<UgoiraMetadataResponse["ugoira_metadata"]> {
  const json = await apiGet<UgoiraMetadataResponse>(
    "/v1/ugoira/metadata",
    { illust_id: String(id) },
    accessToken
  )
  return json?.ugoira_metadata
}

// ---------- 小说 ----------

// 注意：Pixiv 小说接口与插画不同——详情是 /v2/novel/detail（参数 novel_id），
// 正文 /v1/novel/text 也用 novel_id（PixEz 验证）；v1/novel/detail 不存在（404）

export async function novelDetail(
  id: number,
  accessToken: string
): Promise<PixivNovelDetail> {
  const json = await apiGet<PixivNovelDetailResponse>(
    "/v2/novel/detail",
    { novel_id: String(id) },
    accessToken
  )
  return json?.novel
}

export async function relatedNovels(
  id: number,
  accessToken: string
): Promise<PixivPage<PixivNovel>> {
  const json = await apiGet<PixivNovelListResponse>(
    "/v1/novel/related",
    { novel_id: String(id) },
    accessToken
  )
  return { items: json?.novels ?? [], nextURL: json?.next_url ?? null }
}

// ---------- 小说正文（官方阅读器页面） ----------

// 官方 iOS app 的正文获取方式：请求 /webview/v2/novel（阅读器 HTML 页面），
// 正文在页面注入的 window.pixiv.novel.text（纯文本）里，同时有 coverUrl 封面。
// 单独的 /v1/novel/text 接口已不存在（404）。

export interface NovelViewerData {
  text: string
  coverUrl?: string
  title?: string
  textEmbeddedImages?: Record<string, TextEmbeddedImage>
}

export async function novelViewerData(
  id: number,
  accessToken: string
): Promise<NovelViewerData> {
  // 参数与官方 iOS app 8.7.3 抓包一致
  const url =
    `${getApiBaseUrl()}/webview/v2/novel?id=${id}` +
    "&font=gothic&font_size=1.0em&line_height=1.8" +
    "&color=%23B7B7B7&background_color=%231F1F1F" +
    "&mode=horizontal&theme=dark&margin_top=60px&margin_bottom=50px" +
    "&viewer_version=20260126_viewer_comments&view_name=HomeNovel"
  const html = await apiGetText(url, accessToken)
  const novel = extractNovelJson(html)

  let textEmbeddedImages: Record<string, TextEmbeddedImage> | undefined =
    novel?.textEmbeddedImages ||
    novel?.images ||
    novel?.embedded_images ||
    novel?.text_embedded_images ||
    extractEmbeddedImagesFromHtml(html) ||
    undefined

  const text = novel?.text ?? ""

  // 精准检查正文中引用的每一个 [uploadedimage: ID]，确保现存字典中具备完整可用的图片 URL
  const uploadedImageIds: string[] = []
  const upTagRegex = /\[uploadedimage\s*[:：]\s*([^\s\]]+)\s*\]/gi
  let upMatch: RegExpExecArray | null
  while ((upMatch = upTagRegex.exec(text)) != null) {
    const imgId = upMatch[1].trim()
    if (imgId && !uploadedImageIds.includes(imgId)) {
      uploadedImageIds.push(imgId)
    }
  }

  function hasValidEmbeddedUrl(img?: TextEmbeddedImage): boolean {
    if (!img) return false
    return Boolean(
      img.urls?.["1200x1200"] ||
      img.urls?.original ||
      img.urls?.["480mw"] ||
      img.urls?.["240mw"] ||
      img.urls?.["128x128"] ||
      (img as any)?.urls?.large ||
      (img as any)?.urls?.medium ||
      (img as any)?.url
    )
  }

  // 只要正文包含 uploadedimage 且存在任何一张插图未在当前字典中获得有效链接，即触发 Web 端点补全拉取
  const needsFetchWeb = uploadedImageIds.some((imgId) => {
    const item =
      textEmbeddedImages?.[imgId] ||
      (textEmbeddedImages as any)?.[Number(imgId)] ||
      (textEmbeddedImages
        ? Object.values(textEmbeddedImages).find(
            (val: any) =>
              val?.novelImageId === imgId ||
              val?.id === imgId ||
              String(val?.novelImageId) === String(imgId) ||
              String(val?.id) === String(imgId)
          )
        : undefined)
    return !hasValidEmbeddedUrl(item)
  })

  if (needsFetchWeb) {
    try {
      const origin = getWebOrigin()
      const webData = await apiGetPublicJson<{
        body?: { textEmbeddedImages?: Record<string, TextEmbeddedImage> }
      }>(
        `${origin}/ajax/novel/${id}`,
        getAllowedWebOrigins(),
        getWebHeaders(`${origin}/novel/show.php?id=${id}`)
      )
      if (webData?.body?.textEmbeddedImages) {
        textEmbeddedImages = {
          ...(textEmbeddedImages ?? {}),
          ...webData.body.textEmbeddedImages,
        }
      }
    } catch {
      // 降级处理
    }
  }

  return {
    text,
    coverUrl: novel?.coverUrl,
    title: novel?.title,
    textEmbeddedImages,
  }
}

// 括号平衡 JSON 对象提取器，兼容字符串内大括号与转义
function extractBalancedJsonObject(html: string, start: number): any | null {
  let depth = 0
  let inStr = false
  let esc = false
  for (let i = start; i < html.length; i++) {
    const ch = html[i]
    if (inStr) {
      if (esc) esc = false
      else if (ch === "\\") esc = true
      else if (ch === '"') inStr = false
      continue
    }
    if (ch === '"') {
      inStr = true
      continue
    }
    if (ch === "{") {
      depth++
      continue
    }
    if (ch === "}") {
      depth--
      if (depth === 0) {
        try {
          return JSON.parse(html.slice(start, i + 1))
        } catch {
          return null
        }
      }
    }
  }
  return null
}

// 从阅读器 HTML 中提取 window.pixiv.novel 对象
function extractNovelJson(html: string): any | null {
  const marker = "novel: {"
  const idx = html.indexOf(marker)
  if (idx < 0) return null
  const start = html.indexOf("{", idx)
  if (start < 0) return null
  return extractBalancedJsonObject(html, start)
}

// 从阅读器 HTML 中尝试提取独立的 textEmbeddedImages 字典
function extractEmbeddedImagesFromHtml(html: string): Record<string, TextEmbeddedImage> | undefined {
  if (!html) return undefined
  const markers = [
    '"textEmbeddedImages":',
    'textEmbeddedImages:',
    '"text_embedded_images":',
    'text_embedded_images:',
    '"embedded_images":',
    'embedded_images:',
  ]
  for (const marker of markers) {
    const idx = html.indexOf(marker)
    if (idx >= 0) {
      const start = html.indexOf("{", idx)
      if (start >= 0) {
        const obj = extractBalancedJsonObject(html, start)
        if (obj && typeof obj === "object" && Object.keys(obj).length > 0) {
          return obj as Record<string, TextEmbeddedImage>
        }
      }
    }
  }
  return undefined
}

// 小说阅读书签：iOS App 8.7.3 抓包确认。
// GET /v2/novel/markers -> { marked_novels: [{ novel, novel_marker: { page } }], next_url }
export async function novelMarkers(
  accessToken: string
): Promise<PixivPage<PixivNovelMarker>> {
  const json = await apiGet<PixivNovelMarkersResponse>("/v2/novel/markers", {}, accessToken)
  const items = Array.isArray(json?.marked_novels)
    ? json.marked_novels
      .filter((item: any) => item?.novel?.id != null)
      .map((item: any) => ({ ...item, id: item.novel.id }))
    : []
  return { items, nextURL: json?.next_url ?? null }
}

export async function nextNovelMarkers(
  nextURL: string,
  accessToken: string
): Promise<PixivPage<PixivNovelMarker>> {
  const json = await apiGetAbsolute<PixivNovelMarkersResponse>(nextURL, accessToken)
  const items = Array.isArray(json?.marked_novels)
    ? json.marked_novels
      .filter((item: any) => item?.novel?.id != null)
      .map((item: any) => ({ ...item, id: item.novel.id }))
    : []
  return { items, nextURL: json?.next_url ?? null }
}

export async function addNovelMarker(
  novelID: number,
  page: number,
  accessToken: string
): Promise<void> {
  const form: Record<string, string> = {
    novel_id: String(novelID),
    page: String(page),
  }
  try {
    await apiPost("/v2/novel/marker/add", form, accessToken)
    notifyNovelMarkerChanged(novelID, page)
    return
  } catch (err: any) {
    if (err?.status === 404) {
      try {
        await apiPost("/v1/novel/marker/add", form, accessToken)
        notifyNovelMarkerChanged(novelID, page)
        return
      } catch {}
    }
  }

  // Pixiv 官方每本小说仅允许保留一个书签，若已存在其他页书签则可能拒绝直接添加；
  // 先尝试删除旧书签，再重新添加新页码书签
  try {
    await deleteNovelMarker(novelID, accessToken)
  } catch {}

  try {
    await apiPost("/v2/novel/marker/add", form, accessToken)
  } catch (err2: any) {
    if (err2?.status === 404) {
      await apiPost("/v1/novel/marker/add", form, accessToken)
    } else {
      throw err2
    }
  }
  notifyNovelMarkerChanged(novelID, page)
}

export async function deleteNovelMarker(
  novelID: number,
  accessToken: string
): Promise<void> {
  const form: Record<string, string> = {
    novel_id: String(novelID),
  }
  try {
    await apiPost("/v2/novel/marker/delete", form, accessToken)
  } catch (err: any) {
    if (err?.status === 404) {
      await apiPost("/v1/novel/marker/delete", form, accessToken)
    } else {
      throw err
    }
  }
  notifyNovelMarkerChanged(novelID, null)
}

export async function searchNovels(
  options: SearchOptions,
  accessToken: string
): Promise<PixivPage<PixivNovel>> {
  let target = options.target || "partial_match_for_tags"
  let word = compileSearchQuery(options.word)
  if (options.bookmarkThreshold && options.bookmarkThreshold > 0) {
    word = buildBookmarkFilterWord(word, options.bookmarkThreshold)
    if (target === "exact_match_for_tags") {
      target = "partial_match_for_tags"
    }
  }
  const query: Record<string, string> = {
    filter: "for_ios",
    merge_plain_keyword_results: "true",
    search_target: target,
    sort: options.sort || "date_desc",
    word,
  }
  if (options.aiFilter != null) {
    query["search_ai_type"] = String(options.aiFilter)
  }
  if (options.startDate) query["start_date"] = options.startDate
  if (options.endDate) query["end_date"] = options.endDate
  const json = await apiGet<PixivNovelListResponse>(
    "/v1/search/novel",
    query,
    accessToken
  )
  return { items: json?.novels ?? [], nextURL: json?.next_url ?? null }
}

export async function novelComments(
  id: number,
  accessToken: string
): Promise<PixivPage<PixivComment>> {
  const json = await apiGet<PixivCommentsResponse>(
    "/v3/novel/comments",
    { novel_id: String(id) },
    accessToken
  )
  return { items: json?.comments ?? [], nextURL: json?.next_url ?? null }
}

export async function postNovelComment(
  novelID: number,
  comment: string,
  parentCommentID: number | null,
  accessToken: string,
  stampID?: number | null
): Promise<void> {
  const form: Record<string, string> = {
    novel_id: String(novelID),
  }
  if (comment) {
    form["comment"] = comment
  }
  if (stampID != null) {
    form["stamp_id"] = String(stampID)
  }
  if (parentCommentID != null) {
    form["parent_comment_id"] = String(parentCommentID)
  }
  await apiPost("/v1/novel/comment/add", form, accessToken)
}

export async function novelCommentReplies(
  commentID: number,
  accessToken: string
): Promise<PixivPage<PixivComment>> {
  const json = await apiGet<PixivCommentsResponse>(
    "/v2/novel/comment/replies",
    { comment_id: String(commentID) },
    accessToken
  )
  return { items: json?.comments ?? [], nextURL: json?.next_url ?? null }
}

/** 收藏写入面板专用：App API（小说端点无 user_id 参数，仅本人可用） */
export async function novelBookmarkTags(
  restrict: Visibility,
  accessToken: string
): Promise<PixivPage<PixivBookmarkTag>> {
  const json = await apiGet<PixivBookmarkTagListResponse>(
    "/v1/user/bookmark-tags/novel",
    { restrict },
    accessToken
  )
  return { items: json?.bookmark_tags ?? [], nextURL: json?.next_url ?? null }
}

export async function novelBookmarkDetail(
  id: number,
  accessToken: string
): Promise<PixivBookmarkDetail> {
  const json = await apiGet<PixivBookmarkDetailResponse>(
    "/v2/novel/bookmark/detail",
    { novel_id: String(id) },
    accessToken
  )
  const detail = json?.bookmark_detail
  const rawTags = Array.isArray(detail?.tags) ? detail.tags : []
  const tags = rawTags
    .map((tag: any) => ({
      name: typeof tag === "string" ? tag : tag?.name,
      is_registered:
        typeof tag === "string" ? true : tag?.is_registered === true,
    }))
    .filter(
      (tag: any): tag is { name: string; is_registered: boolean } =>
        typeof tag.name === "string" && tag.name.length > 0
    )
  return {
    is_bookmarked: detail?.is_bookmarked === true,
    tags,
    restrict: detail?.restrict === "private" ? "private" : "public",
  }
}

export async function addNovelBookmark(
  id: number,
  restrict: Visibility,
  accessToken: string,
  tags: string[] = []
): Promise<void> {
  const form: Record<string, string | string[]> = {
    novel_id: String(id),
    restrict,
  }
  const clean = tags.map((tag) => tag.trim()).filter((tag) => tag.length > 0)
  if (clean.length > 0) form["tags[]"] = clean
  await apiPost("/v2/novel/bookmark/add", form, accessToken)
  notifyNovelBookmarkChanged(id, true, restrict, clean)
}

export async function removeNovelBookmark(
  id: number,
  accessToken: string
): Promise<void> {
  await apiPost(
    "/v1/novel/bookmark/delete",
    { novel_id: String(id) },
    accessToken
  )
  notifyNovelBookmarkChanged(id, false)
}

export async function deleteNovel(
  id: number,
  accessToken: string
): Promise<void> {
  await apiPost(
    "/v1/novel/delete",
    { novel_id: String(id) },
    accessToken
  )
}

// ---------- 标签百科与摘要 ----------

export async function fetchTagInfo(tagName: string): Promise<PixivTagDetail | null> {
  const cleanTag = tagName.trim()
  if (!cleanTag) return null
  try {
    const origin = getWebOrigin()
    const url = `${origin}/ajax/tag/info?tag=${encodeURIComponent(cleanTag)}`
    const json = await apiGetPublicJson<PixivTagInfoResponse>(
      url,
      getAllowedWebOrigins(),
      {
        Referer: `${origin}/`,
      }
    )
    if (!json || json.error || !json.body) {
      return null
    }
    const body = json.body
    const abstract = body.abstract || body.ja?.abstract || body.en?.abstract || undefined
    const hasEncyclopedia = Boolean(abstract || body.thumbnail)
    return {
      tag: body.tag || cleanTag,
      abstract,
      thumbnailUrl: body.thumbnail || null,
      dicUrl: body.ja?.url || body.en?.url || null,
      hasEncyclopedia,
    }
  } catch {
    return null
  }
}

// ---------- 通知 ----------

export type { PixivNotification, PixivNotificationContent, PixivNotificationViewMore } from "../types"

export async function notifications(
  accessToken: string
): Promise<{ items: PixivNotification[]; nextURL: string | null }> {
  const json = await apiGet<PixivNotificationListResponse>("/v1/notification/list", {}, accessToken)
  return {
    items: json?.notifications ?? [],
    nextURL: json?.next_url ?? null,
  }
}

export async function nextNotifications(
  nextURL: string,
  accessToken: string
): Promise<{ items: PixivNotification[]; nextURL: string | null }> {
  const json = await apiGetAbsolute<PixivNotificationListResponse>(nextURL, accessToken)
  return {
    items: json?.notifications ?? [],
    nextURL: json?.next_url ?? null,
  }
}

export async function notificationViewMore(
  notificationID: number,
  accessToken: string
): Promise<{ items: PixivNotification[]; nextURL: string | null }> {
  const json = await apiGet<PixivNotificationListResponse>(
    "/v1/notification/view-more",
    { notification_id: String(notificationID) },
    accessToken
  )
  return {
    items: json?.notifications ?? [],
    nextURL: json?.next_url ?? null,
  }
}

// ---------- 分页 ----------

export async function nextIllustrations(
  nextURL: string,
  accessToken: string
): Promise<PixivPage<PixivIllustration>> {
  const json = await apiGetAbsolute<PixivIllustListResponse>(nextURL, accessToken)
  return { items: json?.illusts ?? [], nextURL: json?.next_url ?? null }
}

export async function nextWatchlist(
  nextURL: string,
  accessToken: string
): Promise<PixivPage<PixivWatchlistSeries>> {
  const json = await apiGetAbsolute<PixivWatchlistResponse>(nextURL, accessToken)
  const items = json?.series ?? []
  return { items, nextURL: json?.next_url ?? null }
}

export async function nextUsers(
  nextURL: string,
  accessToken: string
): Promise<PixivPage<PixivUserPreview>> {
  const json = await apiGetAbsolute<PixivUserPreviewListResponse>(nextURL, accessToken)
  return { items: json?.user_previews ?? [], nextURL: json?.next_url ?? null }
}

export async function nextComments(
  nextURL: string,
  accessToken: string
): Promise<PixivPage<PixivComment>> {
  const json = await apiGetAbsolute<PixivCommentsResponse>(nextURL, accessToken)
  return { items: json?.comments ?? [], nextURL: json?.next_url ?? null }
}

export async function nextNovels(
  nextURL: string,
  accessToken: string
): Promise<PixivPage<PixivNovel>> {
  const json = await apiGetAbsolute<PixivNovelListResponse>(nextURL, accessToken)
  return { items: json?.novels ?? [], nextURL: json?.next_url ?? null }
}
