import {
  EH_FORUMS_BASE_URL,
  EH_FORUMS_LOGIN_URL,
  getApiUrl,
  getHostBaseUrl,
} from "../config"
import {
  computeFilterCatsBitmask,
  TOPLISTS_TL_PARAM,
  type FavoriteFolderIndex,
  type FavoritesSortOrder,
  type GalleryHost,
  type SearchFilter,
  type ToplistsRange,
} from "../types"

export interface ParsedGalleryUrl {
  gid: string
  token: string
  host: GalleryHost
  page?: number
}

export interface ParsedImagePageUrl {
  imageKey: string
  gid: string
  page: number
  host: GalleryHost
}

function appendQuery(base: string, params: Record<string, string | number | undefined | null>): string {
  const pairs: string[] = []
  const hasExistingQuery = base.includes("?")
  for (const [key, raw] of Object.entries(params)) {
    if (raw === undefined || raw === null || raw === "") continue
    pairs.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(raw))}`)
  }
  if (pairs.length === 0) return base
  return `${base}${hasExistingQuery ? "&" : "?"}${pairs.join("&")}`
}

function filterQueryParams(filter?: SearchFilter): Record<string, string> {
  if (!filter) return {}
  const params: Record<string, string> = {}

  const catsMask = computeFilterCatsBitmask(filter)
  if (catsMask > 0 && catsMask < 1023) {
    params.f_cats = String(catsMask)
  }

  if (!filter.advanced) return params

  params.advsearch = "1"
  if (filter.onlyWithTorrents) params.f_sto = "on"
  if (filter.showExpunged) params.f_sh = "on"

  if (filter.minRatingEnabled && [2, 3, 4, 5].includes(filter.minRating)) {
    params.f_srdd = String(filter.minRating)
  }

  if (filter.pageRangeEnabled) {
    const minP = parseInt(filter.minPages.trim(), 10)
    const maxP = parseInt(filter.maxPages.trim(), 10)
    const validMin = Number.isFinite(minP) && minP > 0
    const validMax = Number.isFinite(maxP) && maxP > 0
    if (validMin && validMax && minP <= maxP) {
      params.f_spf = String(minP)
      params.f_spt = String(maxP)
    } else if (validMin && !validMax) {
      params.f_spf = String(minP)
    } else if (!validMin && validMax) {
      params.f_spt = String(maxP)
    }
  }

  if (filter.disableDefaultLanguageFilter) params.f_sfl = "on"
  if (filter.disableDefaultUploaderFilter) params.f_sfu = "on"
  if (filter.disableDefaultTagsFilter) params.f_sft = "on"

  return params
}

export function buildFrontPageUrl(
  host: GalleryHost,
  filter?: SearchFilter,
  cursor?: { next?: string; prev?: string }
): string {
  const base = `${getHostBaseUrl(host)}/`
  return appendQuery(base, {
    ...filterQueryParams(filter),
    next: cursor?.next,
    prev: cursor?.prev,
  })
}

export function buildSearchUrl(
  host: GalleryHost,
  keyword: string,
  filter?: SearchFilter,
  cursor?: { next?: string; prev?: string }
): string {
  const base = `${getHostBaseUrl(host)}/`
  return appendQuery(base, {
    f_search: keyword.trim() || undefined,
    ...filterQueryParams(filter),
    next: cursor?.next,
    prev: cursor?.prev,
  })
}

export function buildPopularUrl(host: GalleryHost, filter?: SearchFilter): string {
  const base = `${getHostBaseUrl(host)}/popular`
  return appendQuery(base, filterQueryParams(filter))
}

export function buildWatchedUrl(
  host: GalleryHost,
  keyword = "",
  filter?: SearchFilter,
  cursor?: { next?: string; prev?: string }
): string {
  const base = `${getHostBaseUrl(host)}/watched`
  return appendQuery(base, {
    f_search: keyword.trim() || undefined,
    ...filterQueryParams(filter),
    next: cursor?.next,
    prev: cursor?.prev,
  })
}

export function buildToplistsUrl(
  host: GalleryHost,
  range: ToplistsRange,
  pageNum = 0
): string {
  // E-Hentai hosts toplists on e-hentai.org (ExHentai redirects or mirrors toplist.php)
  const base = `${getHostBaseUrl(host)}/toplist.php`
  return appendQuery(base, {
    tl: TOPLISTS_TL_PARAM[range],
    p: pageNum > 0 ? pageNum : undefined,
  })
}

export function buildFavoritesUrl(
  host: GalleryHost,
  folder: FavoriteFolderIndex = -1,
  options?: {
    keyword?: string
    sortOrder?: FavoritesSortOrder
    next?: string
    prev?: string
  }
): string {
  const base = `${getHostBaseUrl(host)}/favorites.php`
  const params: Record<string, string | undefined> = {
    favcat: folder === -1 ? "all" : String(folder),
    next: options?.next,
    prev: options?.prev,
  }
  const kw = options?.keyword?.trim()
  if (kw) {
    params.f_search = kw
    params.sn = "on"
    params.st = "on"
    params.sf = "on"
  }
  if (options?.sortOrder) {
    params.inline_set = options.sortOrder === "favoritedTime" ? "fs_f" : "fs_p"
  }
  return appendQuery(base, params)
}

export function buildGalleryDetailUrl(
  host: GalleryHost,
  gid: string,
  token: string,
  options?: {
    pageNum?: number
    showAllComments?: boolean
    bypassWarning?: boolean
  }
): string {
  const base = `${getHostBaseUrl(host)}/g/${encodeURIComponent(gid)}/${encodeURIComponent(token)}/`
  return appendQuery(base, {
    p: options?.pageNum && options.pageNum > 0 ? options.pageNum : undefined,
    hc: options?.showAllComments ? 1 : undefined,
    nw: options?.bypassWarning ? "always" : undefined,
  })
}

export function buildGalleryMpvUrl(host: GalleryHost, gid: string, token: string): string {
  return `${getHostBaseUrl(host)}/mpv/${encodeURIComponent(gid)}/${encodeURIComponent(token)}/`
}

export function buildAddFavoriteUrl(host: GalleryHost, gid: string, token: string): string {
  return appendQuery(`${getHostBaseUrl(host)}/gallerypopups.php`, {
    gid,
    t: token,
    act: "addfav",
  })
}

export function buildGalleryTorrentsUrl(host: GalleryHost, gid: string, token: string): string {
  return appendQuery(`${getHostBaseUrl(host)}/gallerytorrents.php`, {
    gid,
    t: token,
  })
}

export function buildUConfigUrl(host: GalleryHost): string {
  return `${getHostBaseUrl(host)}/uconfig.php`
}

export function buildUserProfileUrl(uid: string): string {
  return appendQuery(`${EH_FORUMS_BASE_URL}/index.php`, { showuser: uid })
}

export function buildForumLoginPostUrl(): string {
  return `${EH_FORUMS_LOGIN_URL}&CODE=01`
}

export function buildApiEndpointUrl(host: GalleryHost): string {
  return getApiUrl(host)
}

export function buildInlineDisplayModeUrl(
  url: string,
  mode: "m" | "p" | "l" | "e" | "t"
): string {
  return appendQuery(url, { inline_set: `dm_${mode}` })
}

export function appendSkipServerParam(pageUrl: string, nl: string): string {
  if (!nl) return pageUrl
  // Strip any existing `nl=` param before appending the updated reload key
  const cleaned = pageUrl.replace(/([?&])nl=[^&]*&?/g, "$1").replace(/[?&]$/, "")
  return appendQuery(cleaned, { nl })
}

export function normalizeUrlHost(rawUrl: string, host: GalleryHost): string {
  if (!rawUrl) return rawUrl
  try {
    const parsed = new URL(rawUrl)
    const lower = parsed.hostname.toLowerCase()
    if (lower === "e-hentai.org" || lower === "exhentai.org") {
      const target = new URL(getHostBaseUrl(host))
      parsed.protocol = target.protocol
      parsed.hostname = target.hostname
      return parsed.toString()
    }
    return rawUrl
  } catch {
    return rawUrl
  }
}

/**
 * Parses `/g/<gid>/<token>/` URLs from E-Hentai or ExHentai.
 */
export function parseGalleryUrl(rawUrl: string): ParsedGalleryUrl | null {
  const match = rawUrl.match(/https?:\/\/(e-hentai|exhentai)\.org\/g\/(\d+)\/([a-fA-F0-9]+)\/?/i)
  if (!match) return null
  const host: GalleryHost = match[1].toLowerCase() === "exhentai" ? "exhentai" : "ehentai"
  const pageMatch = rawUrl.match(/[?&]p=(\d+)/)
  return {
    host,
    gid: match[2],
    token: match[3],
    page: pageMatch ? parseInt(pageMatch[1], 10) : undefined,
  }
}

/**
 * Parses `/s/<imageKey>/<gid>-<page>` single-page viewer URLs.
 */
export function parseImagePageUrl(rawUrl: string): ParsedImagePageUrl | null {
  const match = rawUrl.match(/https?:\/\/(e-hentai|exhentai)\.org\/s\/([a-fA-F0-9]+)\/(\d+)-(\d+)/i)
  if (!match) return null
  return {
    host: match[1].toLowerCase() === "exhentai" ? "exhentai" : "ehentai",
    imageKey: match[2],
    gid: match[3],
    page: parseInt(match[4], 10),
  }
}

export function formUrlEncode(params: Record<string, string | string[]>): string {
  const parts: string[] = []
  for (const [key, val] of Object.entries(params)) {
    const ek = encodeURIComponent(key)
    if (Array.isArray(val)) {
      for (const item of val) {
        parts.push(`${ek}=${encodeURIComponent(item)}`)
      }
    } else {
      parts.push(`${ek}=${encodeURIComponent(val)}`)
    }
  }
  return parts.join("&")
}
