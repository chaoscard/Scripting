import type { GalleryPageResolver } from "../api/reader"
import { getSettings } from "../store/appStore"
import type { ReaderPageInfo } from "../types"
import {
  getCachedImagePath,
  getCachedUIImage,
  invalidateImageUrl,
  isDiskImageCacheAvailable,
  loadImage,
  loadUIImage,
  prefetchImageUrl,
  prefetchUIImage,
} from "./imageCache"

export interface ReaderPageLoadResult {
  info: ReaderPageInfo
  localFilePath: string | null
  uiImage?: UIImage | null
}

export interface ReaderPrefetcher {
  /**
   * Loads a specific 1-based page at foreground priority and returns `ReaderPageInfo`,
   * resolved `localFilePath` (when offline-downloaded or disk-cached), and/or decoded `uiImage`
   * (so authenticated Reader pages render reliably even without `fileSystem` permission).
   */
  loadPage(pageIndex: number, options?: { priority?: number }): Promise<ReaderPageLoadResult>
  /**
   * Forces an `nl` reload-node refresh for a failed/broken page, invalidating the old cached image.
   */
  reloadPage(pageIndex: number): Promise<ReaderPageLoadResult>
  /**
   * Prefetches adjacent pages around `currentPage` (1-based) using `settings.prefetchPageCount`.
   * Cancels any outdated prefetch waves automatically.
   */
  prefetchAround(currentPage: number, totalPages?: number): void
  /**
   * Cancels all pending background prefetch work (call on Reader unmount).
   */
  cancelAll(): void
}

/**
 * Creates a page-level loader & sliding-window prefetcher bound to a `GalleryPageResolver`.
 */
export function createReaderPrefetcher(resolver: GalleryPageResolver): ReaderPrefetcher {
  let waveId = 0
  let activeController: AbortController | null = null

  const loadPage = async (
    pageIndex: number,
    options: { priority?: number } = {}
  ): Promise<ReaderPageLoadResult> => {
    const info = await resolver.resolvePage(pageIndex)
    if (info.localFilePath) {
      return { info, localFilePath: info.localFilePath, uiImage: null }
    }

    const cachedPath = getCachedImagePath(info.imageUrl)
    if (cachedPath) {
      return {
        info: { ...info, localFilePath: cachedPath },
        localFilePath: cachedPath,
        uiImage: null,
      }
    }

    const priority = options.priority ?? 10
    if (isDiskImageCacheAvailable()) {
      const localFilePath = await loadImage(info.imageUrl, { priority })
      if (localFilePath) {
        return {
          info: { ...info, localFilePath },
          localFilePath,
          uiImage: null,
        }
      }
    }

    // Memory UIImage fallback (works without fileSystem permission & supports authenticated ExHentai images)
    const uiImage = await loadUIImage(info.imageUrl, { priority })
    return {
      info: { ...info, localFilePath: null },
      localFilePath: null,
      uiImage,
    }
  }

  const reloadPage = async (pageIndex: number): Promise<ReaderPageLoadResult> => {
    const refreshed = await resolver.reloadPage(pageIndex)
    if (refreshed.imageUrl) {
      invalidateImageUrl(refreshed.imageUrl)
    }
    if (!refreshed.imageUrl) {
      return { info: { ...refreshed, localFilePath: null }, localFilePath: null, uiImage: null }
    }

    if (isDiskImageCacheAvailable()) {
      const localFilePath = await loadImage(refreshed.imageUrl, {
        priority: 1,
        forceRefresh: true,
      })
      if (localFilePath) {
        return {
          info: { ...refreshed, localFilePath },
          localFilePath,
          uiImage: null,
        }
      }
    }

    const uiImage = await loadUIImage(refreshed.imageUrl, {
      priority: 1,
      forceRefresh: true,
    })
    return {
      info: { ...refreshed, localFilePath: null },
      localFilePath: null,
      uiImage,
    }
  }

  const cancelAll = (): void => {
    waveId += 1
    if (activeController) {
      try {
        activeController.abort()
      } catch {}
      activeController = null
    }
  }

  const prefetchAround = (currentPage: number, totalPagesOverride?: number): void => {
    const total = totalPagesOverride ?? resolver.getTotalPages()
    if (total <= 0) return

    cancelAll()
    const myWave = waveId
    const controller = new AbortController()
    activeController = controller

    const aheadCount = Math.max(1, Math.min(12, getSettings().prefetchPageCount || 5))
    const targets: number[] = []
    for (let offset = 1; offset <= aheadCount; offset++) {
      const p = currentPage + offset
      if (p <= total) targets.push(p)
    }
    if (currentPage - 1 >= 1) {
      targets.push(currentPage - 1)
    }

    const diskReady = isDiskImageCacheAvailable()

    ;(async () => {
      for (let i = 0; i < targets.length; i++) {
        if (myWave !== waveId || controller.signal.aborted) return
        const pageNum = targets[i]
        try {
          const info = await resolver.resolvePage(pageNum, {
            signal: controller.signal,
          })
          if (myWave !== waveId || controller.signal.aborted) return
          if (info.localFilePath || !info.imageUrl) continue
          if (diskReady) {
            if (!getCachedImagePath(info.imageUrl)) {
              void prefetchImageUrl(info.imageUrl, 200 + i)
            }
          } else {
            if (!getCachedUIImage(info.imageUrl)) {
              void prefetchUIImage(info.imageUrl, 200 + i)
            }
          }
        } catch {
          // Prefetch errors are silent
        }
      }
    })()
  }

  return {
    loadPage,
    reloadPage,
    prefetchAround,
    cancelAll,
  }
}
