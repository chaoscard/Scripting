import type { GalleryHost, MPVImageList, ReaderPageInfo } from "../../types"
import { getHostBaseUrl } from "../../config"
import { EhApiError } from "../errors"
import {
  findByTag,
  findFirstById,
  findFirstByTag,
  getAttr,
  parseHtml,
  textContent,
  trimmedText,
} from "../htmlParser"
import { parseResponseErrorFromDoc, parseResponseErrorFromText } from "./responseError"

/**
 * Parses a normal E-Hentai / ExHentai single-page viewer HTML (`/s/<key>/<gid>-<page>`)
 * into `ReaderPageInfo`, including imageUrl, optional originalImageUrl (`#i7`),
 * `nl` reload token (`#loadfail`), and pixel dimensions (`#i2`).
 */
export function parseNormalImagePageHtml(
  html: string,
  pageIndex: number,
  pageUrl: string
): ReaderPageInfo {
  const doc = parseHtml(html)

  const i3 = findFirstById(doc, "i3")
  const img = i3 ? findFirstByTag(i3, "img") : null
  const imageUrl = (getAttr(img, "src") ?? "").trim()

  if (!imageUrl) {
    const err = parseResponseErrorFromDoc(doc, html)
    if (err) throw err
    throw new EhApiError("parseFailed", `第 ${pageIndex} 页图片地址解析失败。`)
  }

  // Original full-res download link (`#i7 a[href]`)
  const i7 = findFirstById(doc, "i7")
  const origAnchor = i7 ? findFirstByTag(i7, "a") : null
  const originalImageUrl = getAttr(origAnchor, "href")?.trim() || null

  // `nl` reload token from `#loadfail` (`onclick="return nl('12345-67890')"`)
  const loadfail = findFirstById(doc, "loadfail")
  const onclick = getAttr(loadfail, "onclick") ?? ""
  const nlMatch = onclick.match(/nl\(\s*['"]([^'"]+)['"]\s*\)/)
  const reloadKey = nlMatch ? nlMatch[1] : null

  // Optional dimensions from `#i2` (e.g. `001.jpg :: 1280 x 1800 :: 420.5 KiB`)
  let width: number | undefined
  let height: number | undefined
  const i2 = findFirstById(doc, "i2")
  if (i2) {
    const dimMatch = trimmedText(i2).match(/(\d+)\s*x\s*(\d+)/i)
    if (dimMatch) {
      width = parseInt(dimMatch[1], 10)
      height = parseInt(dimMatch[2], 10)
    }
  }

  return {
    pageIndex,
    imageUrl,
    originalImageUrl,
    reloadKey,
    width,
    height,
    pageUrl,
  }
}

/**
 * Parses an MPV page HTML (`/mpv/<gid>/<token>/`) for `mpvkey` and `imagelist`.
 */
export function parseMpvHtml(html: string, gid: string): MPVImageList {
  const doc = parseHtml(html)

  let mpvKey: string | null = null
  const pageKeys: Record<number, string> = {}
  const pageNames: Record<number, string> = {}

  for (const script of findByTag(doc, "script")) {
    const text = textContent(script)
    if (!text || !text.includes("mpvkey")) continue

    const keyMatch = text.match(/var\s+mpvkey\s*=\s*["']([^"']+)["']/)
    if (keyMatch) mpvKey = keyMatch[1]

    const listMatch = text.match(/var\s+imagelist\s*=\s*(\[[\s\S]*?\])\s*;/)
    if (listMatch) {
      try {
        const cleaned = listMatch[1].replace(/\\\//g, "/")
        const arr = JSON.parse(cleaned) as Array<{ k?: string; n?: string; t?: string }>
        if (Array.isArray(arr)) {
          for (let i = 0; i < arr.length; i++) {
            const entry = arr[i]
            const pageNum = i + 1
            if (entry?.k) pageKeys[pageNum] = entry.k
            if (entry?.n) pageNames[pageNum] = entry.n
          }
        }
      } catch {
        // Fall through to error check below
      }
    }
  }

  if (!mpvKey || Object.keys(pageKeys).length === 0) {
    const err = parseResponseErrorFromDoc(doc, html)
    if (err) throw err
    throw new EhApiError("parseFailed", "解析 MPV 页面密钥失败。")
  }

  return {
    gid,
    mpvKey,
    pageKeys,
    pageNames,
  }
}

/**
 * Parses JSON returned by `api.php` `method: "imagedispatch"`.
 */
export function parseMpvDispatchJson(
  rawText: string,
  host: GalleryHost,
  pageIndex: number
): ReaderPageInfo {
  let obj: Record<string, unknown>
  try {
    obj = JSON.parse(rawText) as Record<string, unknown>
  } catch {
    const err = parseResponseErrorFromText(rawText)
    if (err) throw err
    throw new EhApiError("parseFailed", "MPV 图片响应解析失败。")
  }

  if (typeof obj.error === "string" && obj.error) {
    throw new EhApiError("httpError", `MPV 请求失败：${obj.error}`)
  }

  const imageUrl = typeof obj.i === "string" ? obj.i.trim() : ""
  if (!imageUrl) {
    throw new EhApiError("parseFailed", "MPV 未返回有效图片地址。")
  }

  const reloadKey =
    typeof obj.s === "number"
      ? String(obj.s)
      : typeof obj.s === "string" && obj.s.length > 0
        ? obj.s
        : null

  const lf = typeof obj.lf === "string" && obj.lf.length > 0 ? obj.lf : null
  const originalImageUrl = lf
    ? lf.startsWith("http")
      ? lf
      : `${getHostBaseUrl(host)}/${lf.replace(/^\/+/, "")}`
    : null

  const width = typeof obj.xres === "number" ? obj.xres : typeof obj.xres === "string" ? parseInt(obj.xres, 10) || undefined : undefined
  const height = typeof obj.yres === "number" ? obj.yres : typeof obj.yres === "string" ? parseInt(obj.yres, 10) || undefined : undefined

  return {
    pageIndex,
    imageUrl,
    originalImageUrl,
    reloadKey,
    width,
    height,
  }
}
