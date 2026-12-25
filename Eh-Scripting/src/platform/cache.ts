import {
  ensureDirectory,
  getAppDataDirectory,
  getPreferredCacheBaseDirectory,
} from "./storage"

// ---------------------------------------------------------------------------
// Standard Cache & Offline Storage Paths
// ---------------------------------------------------------------------------

export function getImageCacheDirectory(): string {
  return ensureDirectory(`${getPreferredCacheBaseDirectory()}/Images`)
}

export function getTagTranslationCacheDirectory(): string {
  return ensureDirectory(`${getPreferredCacheBaseDirectory()}/TagTranslation`)
}

export function getTagTranslationDbFilePath(): string {
  return `${getTagTranslationCacheDirectory()}/db.text.json`
}

export function getDownloadsRootDirectory(): string {
  try {
    return ensureDirectory(`${getAppDataDirectory()}/Downloads`)
  } catch {
    return ensureDirectory(`${getPreferredCacheBaseDirectory()}/Downloads`)
  }
}

export function getGalleryDownloadDirectory(gid: string): string {
  return ensureDirectory(`${getDownloadsRootDirectory()}/${gid}`)
}

// ---------------------------------------------------------------------------
// Pluggable Image Loader Registry
// Decouples UI primitives (RemoteCoverImage) from src/image/ implementation
// so api-engine can register its authenticated LRU disk cache cleanly.
// ---------------------------------------------------------------------------

export interface ImageLoadOptions {
  priority?: number
  headers?: Record<string, string>
  forceRefresh?: boolean
}

export interface ImageResolverAdapter {
  getCachedPath: (url: string) => string | null
  loadImage: (url: string, options?: ImageLoadOptions) => Promise<string | null>
  /** In-memory UIImage lookup (works even without FileManager permission) */
  getCachedUIImage?: (url: string) => UIImage | null
  /** Authenticated in-memory UIImage loader (works even without FileManager permission) */
  loadUIImage?: (url: string, options?: ImageLoadOptions) => Promise<UIImage | null>
  onCacheChanged?: (listener: () => void) => () => void
  clearCache?: () => Promise<void>
  getCacheSizeBytes?: () => number
}

let registeredResolver: ImageResolverAdapter | null = null
const cacheListeners = new Set<() => void>()
let cacheRevisionCounter = 0

export function registerImageResolver(adapter: ImageResolverAdapter): void {
  registeredResolver = adapter
  if (adapter.onCacheChanged) {
    adapter.onCacheChanged(() => {
      notifyImageCacheChanged()
    })
  }
  notifyImageCacheChanged()
}

export function getImageResolver(): ImageResolverAdapter | null {
  return registeredResolver
}

export function getImageCacheRevision(): number {
  return cacheRevisionCounter
}

export function notifyImageCacheChanged(): void {
  cacheRevisionCounter += 1
  for (const listener of cacheListeners) {
    try {
      listener()
    } catch {}
  }
}

export function onImageCacheChanged(listener: () => void): () => void {
  cacheListeners.add(listener)
  return () => {
    cacheListeners.delete(listener)
  }
}

// ---------------------------------------------------------------------------
// Disk Usage Calculation & Cache Cleanup
// ---------------------------------------------------------------------------

export function computeDirectorySizeBytes(dirPath: string): number {
  try {
    if (!FileManager.existsSync(dirPath)) return 0
    const entries = FileManager.readDirectorySync(dirPath, true)
    let total = 0
    for (const rel of entries) {
      const full = `${dirPath}/${rel}`
      try {
        const stat = FileManager.statSync(full)
        if (stat.size > 0 && stat.type !== "directory") {
          total += stat.size
        }
      } catch {}
    }
    return total
  } catch {
    return 0
  }
}

export function getImageCacheSizeBytes(): number {
  if (registeredResolver?.getCacheSizeBytes) {
    try {
      return registeredResolver.getCacheSizeBytes()
    } catch {}
  }
  try {
    return computeDirectorySizeBytes(getImageCacheDirectory())
  } catch {
    return 0
  }
}

export function getDownloadsSizeBytes(): number {
  try {
    return computeDirectorySizeBytes(getDownloadsRootDirectory())
  } catch {
    return 0
  }
}

export async function clearImageCache(): Promise<void> {
  if (registeredResolver?.clearCache) {
    await registeredResolver.clearCache()
    notifyImageCacheChanged()
    return
  }
  try {
    const dir = getImageCacheDirectory()
    if (FileManager.existsSync(dir)) {
      const entries = FileManager.readDirectorySync(dir, false)
      for (const name of entries) {
        try {
          FileManager.removeSync(`${dir}/${name}`)
        } catch {}
      }
    }
  } catch {}
  notifyImageCacheChanged()
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B"
  const units = ["B", "KB", "MB", "GB"]
  let value = bytes
  let idx = 0
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024
    idx += 1
  }
  return idx === 0 ? `${Math.round(value)} B` : `${value.toFixed(1)} ${units[idx]}`
}
