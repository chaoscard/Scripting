import { getOfflinePageFilePath, getSettings } from "../store/appStore"
import type {
  GalleryDetail,
  GalleryHost,
  MPVImageList,
  ReaderPageInfo,
} from "../types"
import { ehFetchText } from "./client"
import { fetchGalleryDetail, fetchGalleryPreviews } from "./detail"
import { EhApiError } from "./errors"
import {
  parseMpvDispatchJson,
  parseMpvHtml,
  parseNormalImagePageHtml,
} from "./parsers/imageParser"
import {
  appendSkipServerParam,
  buildApiEndpointUrl,
  buildGalleryMpvUrl,
  normalizeUrlHost,
} from "./urlBuilder"

/**
 * Fetches MPV metadata (`mpvkey` + 1-based `pageKeys`) for a gallery.
 */
export async function fetchMpvImageList(
  gid: string,
  token: string,
  options: {
    host?: GalleryHost
    mpvUrl?: string | null
    signal?: AbortSignal
  } = {}
): Promise<MPVImageList> {
  const host = options.host ?? getSettings().host
  const url = options.mpvUrl
    ? normalizeUrlHost(options.mpvUrl, host)
    : buildGalleryMpvUrl(host, gid, token)
  const res = await ehFetchText(url, { host, signal: options.signal })
  return parseMpvHtml(res.text, gid)
}

/**
 * Resolves a single page's image URL via E-Hentai's MPV `imagedispatch` JSON endpoint.
 */
export async function resolveMpvPageImage(params: {
  gid: string
  pageIndex: number
  mpvKey: string
  imageKey: string
  reloadKey?: string | null
  host?: GalleryHost
  signal?: AbortSignal
}): Promise<ReaderPageInfo> {
  const host = params.host ?? getSettings().host
  const gidNum = parseInt(params.gid, 10)
  if (!Number.isFinite(gidNum)) {
    throw new EhApiError("parseFailed", "无效的画廊 ID。")
  }

  const body: Record<string, unknown> = {
    method: "imagedispatch",
    gid: gidNum,
    page: params.pageIndex,
    imgkey: params.imageKey,
    mpvkey: params.mpvKey,
  }
  if (params.reloadKey) {
    body.nl = params.reloadKey
  }

  const res = await ehFetchText(buildApiEndpointUrl(host), {
    host,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json,text/plain,*/*",
    },
    body: JSON.stringify(body),
    retries: 1,
    signal: params.signal,
  })

  return parseMpvDispatchJson(res.text, host, params.pageIndex)
}

/**
 * Resolves a normal single-page viewer URL (`/s/<key>/<gid>-<page>`) into `ReaderPageInfo`.
 * Supports optional `reloadKey` (`nl=...`) to switch H@H server nodes on broken images.
 */
export async function resolveNormalPageImage(
  pageUrl: string,
  pageIndex: number,
  options: {
    host?: GalleryHost
    reloadKey?: string | null
    signal?: AbortSignal
  } = {}
): Promise<ReaderPageInfo> {
  const host = options.host ?? getSettings().host
  let targetUrl = normalizeUrlHost(pageUrl, host)
  if (options.reloadKey) {
    targetUrl = appendSkipServerParam(targetUrl, options.reloadKey)
  }
  const res = await ehFetchText(targetUrl, {
    host,
    retries: 2,
    signal: options.signal,
  })
  return parseNormalImagePageHtml(res.text, pageIndex, pageUrl)
}

export interface GalleryPageResolver {
  readonly gid: string
  readonly token: string
  readonly host: GalleryHost
  getTotalPages(): number
  getKnownPageUrl(pageIndex: number): string | undefined
  resolvePage(
    pageIndex: number,
    options?: { forceReload?: boolean; signal?: AbortSignal }
  ): Promise<ReaderPageInfo>
  reloadPage(pageIndex: number, signal?: AbortSignal): Promise<ReaderPageInfo>
}

/**
 * Stateful per-gallery reader page resolver.
 * - Checks offline downloaded files first (instant local playback).
 * - Automatically supports BOTH Multi-Page Viewer (MPV) and normal `/s/...` pagination.
 * - Lazily discovers `/s/...` URLs from detail preview pages (`?p=N`) as the user scrubs anywhere in the gallery.
 * - Deduplicates concurrent requests for the same page and supports `nl` reload-node fallback.
 */
export function createGalleryPageResolver(params: {
  gid: string
  token: string
  pageCount?: number
  detail?: GalleryDetail | null
  host?: GalleryHost
}): GalleryPageResolver {
  const host = params.host ?? getSettings().host
  const { gid, token } = params

  let totalPages = params.detail?.pageCount ?? params.pageCount ?? 0
  let previewPerPage = params.detail?.previewPerPage ?? 0
  let mpvUrl: string | null = params.detail?.mpvUrl ?? null
  let mpvList: MPVImageList | null = null
  let mpvFetchPromise: Promise<MPVImageList | null> | null = null

  const pageUrlMap = new Map<number, string>()
  const loadedPreviewPages = new Set<number>()
  const previewPageInflight = new Map<number, Promise<void>>()
  const resolvedCache = new Map<number, ReaderPageInfo>()
  const pageInflight = new Map<number, Promise<ReaderPageInfo>>()

  const ingestDetail = (detail: GalleryDetail) => {
    if (detail.pageCount > 0) totalPages = detail.pageCount
    if (detail.mpvUrl) mpvUrl = detail.mpvUrl
    if (detail.previews.length > 0 && previewPerPage === 0) {
      previewPerPage = detail.previews.length
    }
    for (const p of detail.previews) {
      pageUrlMap.set(p.pageIndex, p.pageUrl)
    }
    for (const pg of detail.loadedPreviewPages) {
      loadedPreviewPages.add(pg)
    }
  }

  if (params.detail) {
    ingestDetail(params.detail)
  }

  const ensureDetailLoaded = async (signal?: AbortSignal) => {
    if (pageUrlMap.size > 0 || mpvUrl) return
    const detail = await fetchGalleryDetail(gid, token, {
      host,
      showAllComments: false,
      signal,
    })
    ingestDetail(detail)
  }

  const ensureMpvList = async (signal?: AbortSignal): Promise<MPVImageList | null> => {
    if (!mpvUrl) return null
    if (mpvList) return mpvList
    if (!mpvFetchPromise) {
      mpvFetchPromise = fetchMpvImageList(gid, token, { host, mpvUrl, signal })
        .then((list) => {
          mpvList = list
          return list
        })
        .catch(() => {
          // If MPV fails (e.g., no hath perk), fall back seamlessly to normal preview scraping
          mpvUrl = null
          return null
        })
        .finally(() => {
          mpvFetchPromise = null
        })
    }
    return mpvFetchPromise
  }

  const loadPreviewPage = async (previewPageIdx: number, signal?: AbortSignal): Promise<void> => {
    if (loadedPreviewPages.has(previewPageIdx)) return
    const existing = previewPageInflight.get(previewPageIdx)
    if (existing) return existing

    const task = fetchGalleryPreviews(gid, token, previewPageIdx, { host, signal })
      .then((items) => {
        loadedPreviewPages.add(previewPageIdx)
        if (previewPageIdx === 0 && items.length > 0 && previewPerPage === 0) {
          previewPerPage = items.length
        }
        for (const item of items) {
          pageUrlMap.set(item.pageIndex, item.pageUrl)
        }
      })
      .finally(() => {
        previewPageInflight.delete(previewPageIdx)
      })

    previewPageInflight.set(previewPageIdx, task)
    return task
  }

  const ensurePageUrl = async (pageIndex: number, signal?: AbortSignal): Promise<string> => {
    const known = pageUrlMap.get(pageIndex)
    if (known) return known

    await ensureDetailLoaded(signal)
    const afterDetail = pageUrlMap.get(pageIndex)
    if (afterDetail) return afterDetail

    const perPage = previewPerPage > 0 ? previewPerPage : 40
    const estimatedPreviewPage = Math.max(0, Math.floor((pageIndex - 1) / perPage))
    await loadPreviewPage(estimatedPreviewPage, signal)

    const found = pageUrlMap.get(pageIndex)
    if (found) return found

    // Fallback: if site preview rows differ from estimate, probe adjacent preview pages
    for (const delta of [-1, 1, -2, 2]) {
      const candidate = estimatedPreviewPage + delta
      if (candidate < 0 || loadedPreviewPages.has(candidate)) continue
      await loadPreviewPage(candidate, signal)
      const hit = pageUrlMap.get(pageIndex)
      if (hit) return hit
    }

    throw new EhApiError("notFound", `未找到第 ${pageIndex} 页的页面链接。`)
  }

  const resolvePage = async (
    pageIndex: number,
    options: { forceReload?: boolean; signal?: AbortSignal } = {}
  ): Promise<ReaderPageInfo> => {
    // 1. Check offline downloaded file first (unless forcing network reload)
    if (!options.forceReload) {
      const offlinePath = getOfflinePageFilePath(gid, pageIndex)
      if (offlinePath) {
        const cached = resolvedCache.get(pageIndex)
        return {
          pageIndex,
          imageUrl: cached?.imageUrl ?? "",
          originalImageUrl: cached?.originalImageUrl ?? null,
          reloadKey: cached?.reloadKey ?? null,
          pageUrl: cached?.pageUrl ?? pageUrlMap.get(pageIndex),
          localFilePath: offlinePath,
        }
      }
      const cached = resolvedCache.get(pageIndex)
      if (cached) return cached
    }

    const inflightKey = options.forceReload ? -pageIndex : pageIndex
    const existing = pageInflight.get(inflightKey)
    if (existing) return existing

    const run = async (): Promise<ReaderPageInfo> => {
      await ensureDetailLoaded(options.signal)
      const prev = resolvedCache.get(pageIndex)
      const reloadKey = options.forceReload ? prev?.reloadKey ?? null : null

      // Prefer MPV when available
      if (mpvUrl) {
        const list = await ensureMpvList(options.signal)
        const imgKey = list?.pageKeys[pageIndex]
        if (list && imgKey) {
          const info = await resolveMpvPageImage({
            gid,
            pageIndex,
            mpvKey: list.mpvKey,
            imageKey: imgKey,
            reloadKey,
            host,
            signal: options.signal,
          })
          resolvedCache.set(pageIndex, info)
          return info
        }
      }

      // Normal `/s/<key>/<gid>-<page>` flow
      const pageUrl = await ensurePageUrl(pageIndex, options.signal)
      const info = await resolveNormalPageImage(pageUrl, pageIndex, {
        host,
        reloadKey,
        signal: options.signal,
      })
      resolvedCache.set(pageIndex, info)
      return info
    }

    const promise = run().finally(() => {
      pageInflight.delete(inflightKey)
    })
    pageInflight.set(inflightKey, promise)
    return promise
  }

  return {
    gid,
    token,
    host,
    getTotalPages: () => totalPages,
    getKnownPageUrl: (pageIndex) => pageUrlMap.get(pageIndex),
    resolvePage,
    reloadPage: (pageIndex, signal) => resolvePage(pageIndex, { forceReload: true, signal }),
  }
}
