import { getHostBaseUrl } from "../config"
import { getSettings, setFavoriteFolderNames } from "../store/appStore"
import type {
  FavoriteFolderIndex,
  FavoritesSortOrder,
  Gallery,
  GalleryCategory,
  GalleryListResult,
  GalleryTagItem,
  GalleryHost,
  SearchFilter,
  ToplistsRange,
} from "../types"
import { ehFetchText, ehPostApi } from "./client"
import { decodeHtmlEntities } from "./htmlParser"
import { parseCategory, parseGalleryListHtml } from "./parsers/listParser"
import {
  buildFavoritesUrl,
  buildFrontPageUrl,
  buildPopularUrl,
  buildSearchUrl,
  buildToplistsUrl,
  buildWatchedUrl,
} from "./urlBuilder"

export interface ListFetchOptions {
  host?: GalleryHost
  filter?: SearchFilter
  next?: string
  prev?: string
  enrichJapaneseTitles?: boolean
  signal?: AbortSignal
}

interface GDataEntry {
  gid: number
  token?: string
  error?: string
  title?: string
  title_jpn?: string
  category?: string
  thumb?: string
  uploader?: string
  posted?: string
  filecount?: string
  rating?: string
  tags?: string[]
  expunged?: boolean
}

interface GDataResponse {
  gmetadata?: GDataEntry[]
}

function parseFlatTags(rawTags: string[]): GalleryTagItem[] {
  const result: GalleryTagItem[] = []
  for (const raw of rawTags) {
    const idx = raw.indexOf(":")
    if (idx > 0) {
      result.push({
        namespace: raw.slice(0, idx),
        name: raw.slice(idx + 1),
      })
    } else if (raw) {
      result.push({ namespace: "misc", name: raw })
    }
  }
  return result
}

function formatUtcDate(epochSec: number): string {
  const d = new Date(epochSec * 1000)
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`
}

/**
 * Fetches rich metadata (including `title_jpn` and full tag lists) via `api.php` `method: "gdata"`.
 * Automatically chunks into batches of 25 (E-Hentai API limit).
 */
export async function fetchGalleriesMetadata(
  gidList: Array<{ gid: string; token: string }>,
  host: GalleryHost = getSettings().host,
  signal?: AbortSignal
): Promise<Gallery[]> {
  if (gidList.length === 0) return []

  const chunks: Array<Array<[number, string]>> = []
  for (let i = 0; i < gidList.length; i += 25) {
    const batch: Array<[number, string]> = []
    for (const item of gidList.slice(i, i + 25)) {
      const numericGid = parseInt(item.gid, 10)
      if (Number.isFinite(numericGid) && item.token) {
        batch.push([numericGid, item.token])
      }
    }
    if (batch.length > 0) chunks.push(batch)
  }

  const byGid = new Map<string, Gallery>()
  const baseUrl = getHostBaseUrl(host)

  for (const chunk of chunks) {
    const { json } = await ehPostApi<GDataResponse>(
      host,
      {
        method: "gdata",
        gidlist: chunk,
        namespace: 1,
      },
      { signal, retries: 1 }
    )

    for (const entry of json.gmetadata ?? []) {
      if (entry.error || !entry.token || !entry.title) continue
      const gidStr = String(entry.gid)
      const category: GalleryCategory = parseCategory(entry.category ?? "") ?? "Misc"
      const postedSec = entry.posted ? parseInt(entry.posted, 10) : 0
      const tags = parseFlatTags(entry.tags ?? [])
      const langTag = tags.find(
        (t) => t.namespace === "language" && t.name !== "translated" && t.name !== "rewrite"
      )

      byGid.set(gidStr, {
        gid: gidStr,
        token: entry.token,
        title: decodeHtmlEntities(entry.title),
        jpnTitle: entry.title_jpn ? decodeHtmlEntities(entry.title_jpn) : undefined,
        category,
        uploader: entry.uploader,
        rating: entry.rating ? parseFloat(entry.rating) || 0 : 0,
        pageCount: entry.filecount ? parseInt(entry.filecount, 10) || 0 : 0,
        postedDate: postedSec > 0 ? formatUtcDate(postedSec) : "",
        postedTimestamp: postedSec > 0 ? postedSec * 1000 : undefined,
        coverUrl: entry.thumb,
        galleryUrl: `${baseUrl}/g/${gidStr}/${entry.token}/`,
        language: langTag
          ? langTag.name.charAt(0).toUpperCase() + langTag.name.slice(1)
          : undefined,
        tags,
        isExpunged: Boolean(entry.expunged),
      })
    }
  }

  const ordered: Gallery[] = []
  for (const item of gidList) {
    const found = byGid.get(item.gid)
    if (found) ordered.push(found)
  }
  return ordered
}

/**
 * Enriches HTML-parsed galleries with `jpnTitle` (and missing English titles) from `gdata`.
 * Non-fatal: if `gdata` fails or times out, returns the original HTML galleries intact.
 */
async function maybeEnrichTitles(
  galleries: Gallery[],
  host: GalleryHost,
  options?: { enrichJapaneseTitles?: boolean; signal?: AbortSignal }
): Promise<Gallery[]> {
  const shouldEnrich =
    options?.enrichJapaneseTitles ?? getSettings().displayJapaneseTitle
  if (!shouldEnrich || galleries.length === 0) return galleries

  try {
    const meta = await fetchGalleriesMetadata(
      galleries.map((g) => ({ gid: g.gid, token: g.token })),
      host,
      options?.signal
    )
    const map = new Map(meta.map((m) => [m.gid, m]))
    return galleries.map((g) => {
      const m = map.get(g.gid)
      if (!m) return g
      return {
        ...g,
        title: m.title || g.title,
        jpnTitle: m.jpnTitle || g.jpnTitle,
        language: g.language || m.language,
        pageCount: g.pageCount > 0 ? g.pageCount : m.pageCount,
      }
    })
  } catch {
    return galleries
  }
}

export async function fetchFrontPage(
  options: ListFetchOptions = {}
): Promise<GalleryListResult> {
  const host = options.host ?? getSettings().host
  const url = buildFrontPageUrl(host, options.filter, {
    next: options.next,
    prev: options.prev,
  })
  const res = await ehFetchText(url, { host, signal: options.signal })
  const parsed = parseGalleryListHtml(res.text)
  parsed.galleries = await maybeEnrichTitles(parsed.galleries, host, options)
  return parsed
}

export async function searchGalleries(
  keyword: string,
  options: ListFetchOptions = {}
): Promise<GalleryListResult> {
  const host = options.host ?? getSettings().host
  const url = buildSearchUrl(host, keyword, options.filter, {
    next: options.next,
    prev: options.prev,
  })
  const res = await ehFetchText(url, { host, signal: options.signal })
  const parsed = parseGalleryListHtml(res.text)
  parsed.galleries = await maybeEnrichTitles(parsed.galleries, host, options)
  return parsed
}

export async function fetchPopular(
  options: Omit<ListFetchOptions, "next" | "prev"> = {}
): Promise<GalleryListResult> {
  const host = options.host ?? getSettings().host
  const url = buildPopularUrl(host, options.filter)
  const res = await ehFetchText(url, { host, signal: options.signal })
  const parsed = parseGalleryListHtml(res.text)
  parsed.galleries = await maybeEnrichTitles(parsed.galleries, host, options)
  return {
    ...parsed,
    cursor: { hasMore: false },
  }
}

export async function fetchWatched(
  options: ListFetchOptions & { keyword?: string } = {}
): Promise<GalleryListResult> {
  const host = options.host ?? getSettings().host
  const url = buildWatchedUrl(host, options.keyword ?? "", options.filter, {
    next: options.next,
    prev: options.prev,
  })
  const res = await ehFetchText(url, { host, signal: options.signal })
  const parsed = parseGalleryListHtml(res.text)
  parsed.galleries = await maybeEnrichTitles(parsed.galleries, host, options)
  return parsed
}

export async function fetchToplists(
  range: ToplistsRange,
  options: {
    host?: GalleryHost
    pageNum?: number
    enrichJapaneseTitles?: boolean
    signal?: AbortSignal
  } = {}
): Promise<GalleryListResult> {
  // E-Hentai serves toplists on e-hentai.org
  const host = options.host ?? "ehentai"
  const url = buildToplistsUrl("ehentai", range, options.pageNum ?? 0)
  const res = await ehFetchText(url, { host: "ehentai", signal: options.signal })
  const parsed = parseGalleryListHtml(res.text)
  parsed.galleries = await maybeEnrichTitles(parsed.galleries, host, options)
  return parsed
}

export async function fetchFavorites(
  folder: FavoriteFolderIndex = -1,
  options: {
    host?: GalleryHost
    keyword?: string
    sortOrder?: FavoritesSortOrder
    next?: string
    prev?: string
    enrichJapaneseTitles?: boolean
    signal?: AbortSignal
  } = {}
): Promise<GalleryListResult> {
  const host = options.host ?? getSettings().host
  const url = buildFavoritesUrl(host, folder, {
    keyword: options.keyword,
    sortOrder: options.sortOrder,
    next: options.next,
    prev: options.prev,
  })
  const res = await ehFetchText(url, { host, signal: options.signal })
  const parsed = parseGalleryListHtml(res.text)

  if (parsed.favoriteNames) {
    setFavoriteFolderNames(parsed.favoriteNames)
  }

  parsed.galleries = await maybeEnrichTitles(parsed.galleries, host, options)
  return parsed
}
