import { ehFetchBinary } from "../api/client"
import { fetchGalleryDetail } from "../api/detail"
import { formatEhError } from "../api/errors"
import { createGalleryPageResolver } from "../api/reader"
import { getGalleryDownloadDirectory } from "../platform/cache"
import {
  readTextFileSafe,
  writeDataFileAtomically,
  writeTextFileAtomically,
} from "../platform/storage"
import {
  getDownloadTask,
  getDownloadTasks,
  getSettings,
  removeDownloadTask,
  upsertDownloadTask,
} from "../store/appStore"
import type { DownloadTask, Gallery, GalleryDetail, GalleryHost } from "../types"

const MANIFEST_FILENAME = "manifest.json"
const PAGES_SUBDIR = "pages"

interface ActiveRun {
  controller: AbortController
  paused: boolean
  deleted: boolean
}

const activeRuns = new Map<string, ActiveRun>()

function padPageNumber(pageIndex: number): string {
  return String(pageIndex).padStart(4, "0")
}

function inferExtFromUrlOrType(url: string, contentType?: string | null): string {
  const ct = (contentType ?? "").toLowerCase()
  if (ct.includes("png")) return "png"
  if (ct.includes("webp")) return "webp"
  if (ct.includes("gif")) return "gif"
  if (ct.includes("avif")) return "avif"
  try {
    const pathname = new URL(url).pathname.toLowerCase()
    const m = pathname.match(/\.(jpe?g|png|webp|gif|avif)$/)
    if (m) return m[1] === "jpeg" ? "jpg" : m[1]
  } catch {}
  return "jpg"
}

function saveManifest(task: DownloadTask): void {
  try {
    writeTextFileAtomically(
      `${task.localDir}/${MANIFEST_FILENAME}`,
      JSON.stringify(task, null, 2)
    )
  } catch {}
}

function fileExistsNonEmpty(path: string | undefined): boolean {
  if (!path) return false
  try {
    if (!FileManager.existsSync(path)) return false
    return FileManager.statSync(path).size > 0
  } catch {
    return false
  }
}

async function downloadCoverIfMissing(gallery: Gallery, localDir: string): Promise<void> {
  if (!gallery.coverUrl) return
  const coverPath = `${localDir}/cover.jpg`
  if (fileExistsNonEmpty(coverPath)) return
  try {
    const res = await ehFetchBinary(gallery.coverUrl)
    writeDataFileAtomically(coverPath, res.data)
  } catch {}
}

/**
 * Starts or resumes an offline gallery download. Progress and per-page local file paths
 * are persisted continuously to `src/store/` and `<localDir>/manifest.json`.
 */
export async function startGalleryDownload(
  gallery: Gallery,
  options: {
    detail?: GalleryDetail | null
    host?: GalleryHost
  } = {}
): Promise<DownloadTask> {
  const { gid, token } = gallery
  const existingRun = activeRuns.get(gid)
  if (existingRun) {
    return getDownloadTask(gid)!
  }

  const host = options.host ?? getSettings().host
  let localDir: string
  let pagesDir: string
  try {
    localDir = getGalleryDownloadDirectory(gid)
    pagesDir = `${localDir}/${PAGES_SUBDIR}`
    if (!FileManager.existsSync(pagesDir)) {
      FileManager.createDirectorySync(pagesDir, true)
    }
  } catch {
    const failed = upsertDownloadTask({
      gid,
      token,
      gallery,
      status: "failed",
      completedPages: 0,
      totalPages: options.detail?.pageCount || gallery.pageCount || 0,
      failedPages: [],
      localDir: "",
      pageFiles: {},
      createdAt: Date.now(),
      updatedAt: Date.now(),
      error: "未授权文件读写权限，请先在「设置 → 缓存与存储」中授予文件访问权限。",
    })
    return failed
  }

  const existingTask = getDownloadTask(gid)
  const pageFiles: Record<number, string> = {}
  if (existingTask?.pageFiles) {
    for (const [k, p] of Object.entries(existingTask.pageFiles)) {
      const idx = parseInt(k, 10)
      if (Number.isFinite(idx) && fileExistsNonEmpty(p)) {
        pageFiles[idx] = p
      }
    }
  }

  const totalPages = options.detail?.pageCount || gallery.pageCount || existingTask?.totalPages || 0
  const initialTask = upsertDownloadTask({
    gid,
    token,
    gallery,
    status: "downloading",
    completedPages: Object.keys(pageFiles).length,
    totalPages,
    failedPages: [],
    localDir,
    pageFiles,
    createdAt: existingTask?.createdAt ?? Date.now(),
    updatedAt: Date.now(),
    error: null,
  })
  saveManifest(initialTask)

  const run: ActiveRun = {
    controller: new AbortController(),
    paused: false,
    deleted: false,
  }
  activeRuns.set(gid, run)

  // Execute download pipeline asynchronously so callers get immediate task state
  void runDownloadPipeline(initialTask, run, host, options.detail ?? null)
  return initialTask
}

async function runDownloadPipeline(
  initialTask: DownloadTask,
  run: ActiveRun,
  host: GalleryHost,
  initialDetail: GalleryDetail | null
): Promise<void> {
  const { gid, token, gallery, localDir } = initialTask
  const pagesDir = `${localDir}/${PAGES_SUBDIR}`
  const pageFiles: Record<number, string> = { ...initialTask.pageFiles }
  const failedPagesSet = new Set<number>()

  try {
    void downloadCoverIfMissing(gallery, localDir)

    let detail = initialDetail
    if (!detail || detail.pageCount <= 0) {
      detail = await fetchGalleryDetail(gid, token, {
        host,
        showAllComments: false,
        signal: run.controller.signal,
      })
    }

    if (run.paused || run.deleted || run.controller.signal.aborted) return

    const totalPages = detail.pageCount || gallery.pageCount
    const resolver = createGalleryPageResolver({
      gid,
      token,
      pageCount: totalPages,
      detail,
      host,
    })

    const pendingPages: number[] = []
    for (let p = 1; p <= totalPages; p++) {
      if (!fileExistsNonEmpty(pageFiles[p])) {
        pendingPages.push(p)
      }
    }

    const syncProgress = (statusOverride?: DownloadTask["status"], error?: string | null) => {
      if (run.deleted) return
      const completed = Object.keys(pageFiles).length
      const failedArr = Array.from(failedPagesSet).sort((a, b) => a - b)
      const status: DownloadTask["status"] =
        statusOverride ??
        (run.paused
          ? "paused"
          : completed >= totalPages && totalPages > 0
            ? "completed"
            : failedArr.length > 0 && pendingPages.length === 0
              ? "failed"
              : "downloading")

      const next = upsertDownloadTask({
        gid,
        token,
        gallery: {
          ...gallery,
          pageCount: totalPages,
          title: detail?.title || gallery.title,
          jpnTitle: detail?.jpnTitle || gallery.jpnTitle,
        },
        status,
        completedPages: completed,
        totalPages,
        failedPages: failedArr,
        localDir,
        pageFiles: { ...pageFiles },
        createdAt: initialTask.createdAt,
        updatedAt: Date.now(),
        error: error ?? null,
      })
      saveManifest(next)
    }

    syncProgress("downloading", null)

    const concurrency = Math.max(1, Math.min(5, getSettings().downloadConcurrency || 3))
    let cursor = 0

    const worker = async () => {
      while (cursor < pendingPages.length) {
        if (run.paused || run.deleted || run.controller.signal.aborted) return
        const pageIndex = pendingPages[cursor++]
        let saved = false

        for (let attempt = 0; attempt < 2 && !saved; attempt++) {
          if (run.paused || run.deleted || run.controller.signal.aborted) return
          try {
            const pageInfo =
              attempt === 0
                ? await resolver.resolvePage(pageIndex, { signal: run.controller.signal })
                : await resolver.reloadPage(pageIndex, run.controller.signal)

            if (!pageInfo.imageUrl) throw new Error("Empty image URL")

            const binary = await ehFetchBinary(pageInfo.imageUrl, {
              signal: run.controller.signal,
            })
            const ct = (binary.contentType ?? "").toLowerCase()
            if (ct.includes("text/html")) {
              throw new Error("Unexpected HTML response for image")
            }

            const ext = inferExtFromUrlOrType(pageInfo.imageUrl, binary.contentType)
            const targetPath = `${pagesDir}/page_${padPageNumber(pageIndex)}.${ext}`
            writeDataFileAtomically(targetPath, binary.data)

            pageFiles[pageIndex] = targetPath
            failedPagesSet.delete(pageIndex)
            saved = true
          } catch {
            if (attempt === 1) {
              failedPagesSet.add(pageIndex)
            }
          }
        }

        syncProgress("downloading", null)
      }
    }

    const workers: Promise<void>[] = []
    for (let i = 0; i < Math.min(concurrency, Math.max(1, pendingPages.length)); i++) {
      workers.push(worker())
    }
    await Promise.all(workers)

    if (run.deleted) return
    if (run.paused) {
      syncProgress("paused", null)
      return
    }

    const completed = Object.keys(pageFiles).length
    if (completed >= totalPages && totalPages > 0 && failedPagesSet.size === 0) {
      syncProgress("completed", null)
    } else {
      syncProgress(
        "failed",
        failedPagesSet.size > 0
          ? `有 ${failedPagesSet.size} 页下载失败，可点击重试`
          : "下载未完成"
      )
    }
  } catch (err) {
    if (run.deleted) return
    if (run.paused || run.controller.signal.aborted) {
      const current = getDownloadTask(gid)
      if (current) {
        const pausedTask = upsertDownloadTask({
          ...current,
          status: "paused",
          error: null,
        })
        saveManifest(pausedTask)
      }
      return
    }
    const current = getDownloadTask(gid) ?? initialTask
    const failedTask = upsertDownloadTask({
      ...current,
      status: "failed",
      error: formatEhError(err),
    })
    saveManifest(failedTask)
  } finally {
    if (activeRuns.get(gid) === run) {
      activeRuns.delete(gid)
    }
  }
}

export function pauseGalleryDownload(gid: string): void {
  const run = activeRuns.get(gid)
  if (run) {
    run.paused = true
    try {
      run.controller.abort()
    } catch {}
    activeRuns.delete(gid)
  }
  const task = getDownloadTask(gid)
  if (task && (task.status === "downloading" || task.status === "queued")) {
    const updated = upsertDownloadTask({
      ...task,
      status: "paused",
      error: null,
    })
    saveManifest(updated)
  }
}

export async function resumeGalleryDownload(gid: string): Promise<DownloadTask | null> {
  const task = getDownloadTask(gid)
  if (!task) return null
  return startGalleryDownload(task.gallery)
}

export async function retryFailedGalleryDownload(gid: string): Promise<DownloadTask | null> {
  return resumeGalleryDownload(gid)
}

export function deleteGalleryDownload(gid: string): void {
  const run = activeRuns.get(gid)
  if (run) {
    run.deleted = true
    run.paused = true
    try {
      run.controller.abort()
    } catch {}
    activeRuns.delete(gid)
  }

  const task = getDownloadTask(gid)
  if (task?.localDir) {
    try {
      if (FileManager.existsSync(task.localDir)) {
        FileManager.removeSync(task.localDir)
      }
    } catch {}
  }
  removeDownloadTask(gid)
}

export function isGalleryDownloaded(gid: string): boolean {
  const task = getDownloadTask(gid)
  return Boolean(task && task.status === "completed" && task.completedPages > 0)
}

export function getDownloadedGalleryCoverPath(gid: string): string | null {
  const task = getDownloadTask(gid)
  if (!task?.localDir) return null
  const coverPath = `${task.localDir}/cover.jpg`
  return fileExistsNonEmpty(coverPath) ? coverPath : null
}

/**
 * Called at app startup: reconciles any tasks interrupted by app termination
 * (resets `"downloading"`/`"queued"` -> `"paused"`) and verifies on-disk files.
 */
export function reconcileDownloadsOnStartup(): void {
  const tasks = getDownloadTasks()
  for (const task of tasks) {
    let changed = false
    const verifiedFiles: Record<number, string> = {}
    for (const [k, p] of Object.entries(task.pageFiles ?? {})) {
      const idx = parseInt(k, 10)
      if (Number.isFinite(idx) && fileExistsNonEmpty(p)) {
        verifiedFiles[idx] = p
      } else {
        changed = true
      }
    }

    const completedPages = Object.keys(verifiedFiles).length
    let nextStatus = task.status
    if (nextStatus === "downloading" || nextStatus === "queued") {
      nextStatus =
        completedPages >= task.totalPages && task.totalPages > 0 ? "completed" : "paused"
      changed = true
    } else if (nextStatus === "completed" && task.totalPages > 0 && completedPages < task.totalPages) {
      nextStatus = "paused"
      changed = true
    }

    if (changed || completedPages !== task.completedPages) {
      const updated = upsertDownloadTask({
        ...task,
        status: nextStatus,
        completedPages,
        pageFiles: verifiedFiles,
      })
      saveManifest(updated)
    }

    // Backfill manifest if missing
    if (task.localDir && !readTextFileSafe(`${task.localDir}/${MANIFEST_FILENAME}`)) {
      saveManifest(task)
    }
  }
}
