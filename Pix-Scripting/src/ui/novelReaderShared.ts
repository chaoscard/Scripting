// 小说阅读链路共用工具：详情页正文引擎（NovelReaderEngine）与沉浸阅读器（NovelImmersiveReader）共用。
// 2026-12-02 收敛：这四个函数原先在两个文件里各存一份，改一侧容易漏另一侧。
import {
  resolveFontName,
  type NovelReaderSettings,
} from "../store/novelReaderSettings"
import type { TextEmbeddedImage } from "../types"
import type { NovelChunkItem } from "./NovelReader"

/** 本地图片文件 → data URL（WebView 无法直读沙盒路径） */
export function getLocalImageDataUrl(filePath: string): string | null {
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

/** pixiv 上传图对象 → 可用 URL */
export function getUploadedImageUrl(info?: TextEmbeddedImage): string | null {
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

/** 正文图片块 → 可用 URL（先看块内 info，再按 imageId 反查 imagesMap） */
export function resolveUploadedImageUrl(
  chunk: NovelChunkItem,
  imagesMap?: Record<string, TextEmbeddedImage>
): string | null {
  const directUrl = getUploadedImageUrl(chunk.info)
  if (directUrl) return directUrl

  if (!chunk.imageId || !imagesMap) return null
  const id = chunk.imageId
  const imgObj =
    imagesMap[id] ||
    (imagesMap as any)[Number(id)] ||
    Object.values(imagesMap).find(
      (img: any) =>
        img?.novelImageId === id ||
        img?.id === id ||
        String(img?.novelImageId) === String(id) ||
        String(img?.id) === String(id)
    )

  return getUploadedImageUrl(imgObj)
}

/** 版式字体 → CSS font-family 串 */
export function resolveFontFamily(settings: NovelReaderSettings): string {
  if (settings.fontId === "songti") {
    return "ui-serif, 'Songti SC', 'Source Han Serif SC', serif"
  }
  if (settings.fontId === "kaiti") {
    return "'Kaiti SC', 'STKaiti', serif"
  }
  if (settings.fontId === "yuanti") {
    return "'Yuanti SC', 'STYuan', sans-serif"
  }
  if (settings.fontId === "hiragino_mincho") {
    return "'Hiragino Mincho ProN', 'HiraMinProN-W3', serif"
  }
  if (settings.fontId === "hiragino_maru") {
    return "'Hiragino Maru Gothic ProN', 'HiraMaruProN-W4', sans-serif"
  }
  if (settings.fontId === "hiragino_sans") {
    return "'Hiragino Sans', 'Hiragino Kaku Gothic ProN', sans-serif"
  }
  const fontName = resolveFontName(
    settings.fontId,
    settings.customFontPostscriptName
  )
  if (fontName) {
    return `"${fontName}", -apple-system, BlinkMacSystemFont, sans-serif`
  }
  return "-apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif"
}

/**
 * 小说 WebView 的「释放闸门」。
 *
 * 快速进出详情页时，旧实例的 stopLoading / dispose 与新实例的 loadHTML 会并发，
 * 两份 MB 级文档同时驻留渲染进程，系统回收进程后正文就是纯白。
 * 这里把所有释放登记到一条链上：新实例的首帧装载等它们全部结束后再开始。
 *
 * 只覆盖「换实例」（进出页面）；同一实例内换文档（横竖排 / 换章）不排队。
 */
let novelWebViewRelease: Promise<void> = Promise.resolve()

/** 登记一次 WebView 释放（stopLoading + dispose），后续装载会等它结束 */
export function registerNovelWebViewRelease(
  release: () => Promise<void> | void
): void {
  novelWebViewRelease = novelWebViewRelease.then(release).catch(() => {})
}

/** 等所有已登记的释放结束后再执行（用于新实例的首帧装载） */
export function runAfterNovelWebViewRelease(task: () => void): void {
  void novelWebViewRelease.then(task).catch(() => {})
}
