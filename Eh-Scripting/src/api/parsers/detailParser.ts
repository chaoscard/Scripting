import type {
  CommentSegment,
  GalleryComment,
  GalleryDetail,
  GalleryPreviewItem,
  GalleryTagGroup,
  GalleryTagItem,
  GalleryVisibility,
} from "../../types"
import { EhApiError } from "../errors"
import {
  findAll,
  findByClass,
  findByTag,
  findFirst,
  findFirstByClass,
  findFirstById,
  findFirstByTag,
  getAttr,
  hasClass,
  parseHtml,
  textContent,
  trimmedText,
  type HtmlNode,
} from "../htmlParser"
import { parseCategory, parseStarRating, parseTagVoteStrength } from "./listParser"
import { parseResponseErrorFromDoc } from "./responseError"

function parsePageIndexFromTitle(title: string | undefined): number | null {
  if (!title) return null
  const colonIdx = title.indexOf(":")
  const head = colonIdx >= 0 ? title.slice(0, colonIdx) : title
  const cleaned = head.replace(/^Page\s+/i, "").trim()
  const n = parseInt(cleaned, 10)
  return Number.isFinite(n) && n > 0 ? n : null
}

/**
 * Parses preview thumbnails & single-page `/s/...` links from a detail page's `#gdt` container.
 * Handles BOTH E-Hentai's sprite sheet format (`width:Xpx;height:Ypx;background:...url(U) -OFFSETpx 0`)
 * and standalone thumbnails (`url(U)` or `<img>`).
 */
export function parsePreviewItemsFromDoc(doc: HtmlNode): GalleryPreviewItem[] {
  const gdt = findFirstById(doc, "gdt")
  if (!gdt) return []

  const items: GalleryPreviewItem[] = []
  const seenPages = new Set<number>()

  const anchors = findByTag(gdt, "a")
  for (const a of anchors) {
    const pageUrl = (getAttr(a, "href") ?? "").trim()
    if (!pageUrl || !pageUrl.includes("/s/")) continue

    // Case A: Modern/classic `<a href="/s/..."><div title="Page N: ..." style="...">`
    const styledDiv = findFirst(
      a,
      (el) => el.tag === "div" && Boolean(getAttr(el, "style")) && Boolean(getAttr(el, "title"))
    )

    if (styledDiv) {
      const style = getAttr(styledDiv, "style") ?? ""
      const title = getAttr(styledDiv, "title")
      const pageIndex = parsePageIndexFromTitle(title)
      if (!pageIndex || seenPages.has(pageIndex)) continue

      // Check combined sprite sheet: `width:200px;height:300px;background:transparent url(URL) -0px 0 no-repeat`
      const spriteMatch = style.match(
        /width\s*:\s*(\d+)px\s*;\s*height\s*:\s*(\d+)px\s*;[^;]*background[^:]*:[^;]*url\((['"]?)([^)'"]+)\3\)\s+(-?\d+(?:px)?)\s+(-?\d+(?:px)?)/i
      )
      if (spriteMatch) {
        const spriteWidth = parseInt(spriteMatch[1], 10)
        const spriteHeight = parseInt(spriteMatch[2], 10)
        const thumbUrl = spriteMatch[4].trim()
        const rawXToken = spriteMatch[5]
        const rawYToken = spriteMatch[6]
        const rawX = parseInt(rawXToken, 10)
        const rawY = parseInt(rawYToken, 10)
        // E-Hentai marks sprite sheet tile 0 with `-0px` (and `/m/`, `/c/`, `/c2/` paths)
        const isSpriteSheet =
          rawXToken.startsWith("-") ||
          rawYToken.startsWith("-") ||
          rawX !== 0 ||
          rawY !== 0 ||
          /\/(?:m|c\d*)\//i.test(thumbUrl)

        seenPages.add(pageIndex)
        items.push({
          pageIndex,
          pageUrl,
          thumbUrl,
          isSpriteSheet,
          spriteOffsetX: isSpriteSheet ? Math.abs(rawX) : undefined,
          spriteOffsetY: isSpriteSheet ? Math.abs(rawY) : undefined,
          spriteWidth: isSpriteSheet ? spriteWidth : undefined,
          spriteHeight: isSpriteSheet ? spriteHeight : undefined,
        })
        continue
      }

      // Standalone background url(...)
      const urlMatch = style.match(/url\((['"]?)([^)'"]+)\1\)/i)
      if (urlMatch) {
        const thumbUrl = urlMatch[2].trim()
        seenPages.add(pageIndex)
        items.push({
          pageIndex,
          pageUrl,
          thumbUrl,
          isSpriteSheet: false,
        })
        continue
      }
    }

    // Case B: `<img src="..." title="Page N: ...">` inside `<a>` (large preview layout)
    const img = findFirstByTag(a, "img")
    if (img) {
      const thumbUrl = (getAttr(img, "src") ?? "").trim()
      const pageIndex =
        parsePageIndexFromTitle(getAttr(img, "title")) ??
        parsePageIndexFromTitle(getAttr(a, "title")) ??
        (() => {
          const m = pageUrl.match(/-(\d+)$/)
          return m ? parseInt(m[1], 10) : null
        })()
      if (thumbUrl && pageIndex && !seenPages.has(pageIndex)) {
        seenPages.add(pageIndex)
        items.push({
          pageIndex,
          pageUrl,
          thumbUrl,
          isSpriteSheet: false,
        })
      }
    }
  }

  items.sort((a, b) => a.pageIndex - b.pageIndex)
  return items
}

export function parsePreviewItemsHtml(html: string): GalleryPreviewItem[] {
  const doc = parseHtml(html)
  const items = parsePreviewItemsFromDoc(doc)
  if (items.length === 0) {
    const err = parseResponseErrorFromDoc(doc, html)
    if (err) throw err
  }
  return items
}

function parsePreviewPageCount(doc: HtmlNode, totalImages: number, loadedCount: number): number {
  const ptt = findFirstByClass(doc, "ptt", "table")
  if (ptt) {
    let max = 1
    for (const td of findByTag(ptt, "td")) {
      const n = parseInt(trimmedText(td), 10)
      if (Number.isFinite(n) && n > max) max = n
    }
    return max
  }

  const gpc = findFirstByClass(doc, "gpc", "p")
  if (gpc) {
    const text = trimmedText(gpc)
    const m = text.match(/Showing\s+\d+\s*-\s*(\d+)\s+of\s+([\d,]+)/i)
    if (m) {
      const perPage = parseInt(m[1], 10)
      const total = parseInt(m[2].replace(/,/g, ""), 10)
      if (perPage > 0 && total > 0) {
        return Math.max(1, Math.ceil(total / perPage))
      }
    }
  }

  if (loadedCount > 0 && totalImages > loadedCount) {
    return Math.ceil(totalImages / loadedCount)
  }
  return 1
}

function parseFavoriteSlotFromSprite(gdfNode: HtmlNode): {
  index: number | null
  name: string | null
} {
  const favLink = findFirstById(gdfNode, "favoritelink")
  const rawName = trimmedText(favLink)
  if (!rawName || rawName.includes("Add to Favorites")) {
    return { index: null, name: null }
  }

  const favDiv = findFirstById(gdfNode, "fav")
  const styledDiv = favDiv ? findFirst(favDiv, (el) => el.tag === "div" && Boolean(getAttr(el, "style"))) : null
  const style = getAttr(styledDiv, "style") ?? ""
  const posMatch = style.match(/background-position\s*:\s*([^;]+)/i)
  if (posMatch) {
    const nums = posMatch[1]
      .trim()
      .split(/\s+/)
      .map((token) => parseInt(token.replace(/px$/i, ""), 10))
      .filter((n) => Number.isFinite(n))
    const vertical = nums[nums.length - 1]
    if (vertical !== undefined) {
      const steps = -vertical - 2
      if (steps >= 0 && steps % 19 === 0 && steps / 19 < 10) {
        return { index: steps / 19, name: rawName }
      }
    }
  }

  const defaultMatch = rawName.match(/^Favorites\s+(\d)$/i)
  if (defaultMatch) {
    return { index: parseInt(defaultMatch[1], 10), name: rawName }
  }

  return { index: null, name: rawName }
}

function parseDetailTags(gd4Node: HtmlNode): GalleryTagGroup[] {
  const groups: GalleryTagGroup[] = []
  for (const tr of findByTag(gd4Node, "tr")) {
    const tc = findFirstByClass(tr, "tc", "td")
    if (!tc) continue
    const rawNs = trimmedText(tc).replace(/:$/, "").trim()
    if (!rawNs) continue

    const tags: GalleryTagItem[] = []
    for (const div of findByTag(tr, "div")) {
      const a = findFirstByTag(div, "a")
      if (!a) continue
      let text = trimmedText(a) || trimmedText(div)
      if (!text) continue
      const pipeIdx = text.indexOf(" | ")
      if (pipeIdx >= 0) text = text.slice(0, pipeIdx).trim()

      const aClass = (getAttr(a, "class") ?? "").trim()
      tags.push({
        namespace: rawNs,
        name: text,
        isVotedUp: aClass === "tup",
        isVotedDown: aClass === "tdn",
        voteStrength: parseTagVoteStrength(getAttr(div, "class")),
      })
    }

    if (tags.length > 0) {
      groups.push({ namespace: rawNs, tags })
    }
  }
  return groups
}

function parseVisibility(raw: string): GalleryVisibility {
  const v = raw.trim()
  if (v === "Yes") return { visible: true }
  const m = v.match(/\(([^)]+)\)/)
  return { visible: false, reason: m ? m[1] : v }
}

function parseCommentBody(c6Node: HtmlNode): {
  text: string
  links: string[]
  imageUrls: string[]
  segments: CommentSegment[]
} {
  const links: string[] = []
  const imageUrls: string[] = []
  const parts: string[] = []
  const segments: CommentSegment[] = []
  let pendingText = ""

  const flushText = () => {
    const cleaned = pendingText.replace(/\u00A0/g, " ")
    if (cleaned.trim()) {
      segments.push({ type: "text", text: cleaned })
    }
    pendingText = ""
  }

  const walk = (node: HtmlNode) => {
    if (node.type === "text") {
      const t = node.text ?? ""
      parts.push(t)
      pendingText += t
      return
    }
    const tag = node.tag
    if (tag === "br") {
      parts.push("\n")
      pendingText += "\n"
      return
    }
    if (tag === "img") {
      const src = getAttr(node, "src")?.trim()
      if (src) {
        flushText()
        imageUrls.push(src)
        segments.push({ type: "image", url: src })
      }
      return
    }
    if (tag === "a") {
      const href = getAttr(node, "href")?.trim()
      const innerImg = findFirstByTag(node, "img")
      if (href && !links.includes(href)) links.push(href)
      if (innerImg) {
        const src = getAttr(innerImg, "src")?.trim()
        if (src) {
          flushText()
          imageUrls.push(src)
          segments.push({ type: "image", url: src })
        }
        return
      }
      const linkText = trimmedText(node)
      if (href) {
        flushText()
        parts.push(linkText || href)
        segments.push({ type: "link", text: linkText || href, url: href })
        return
      }
      if (node.children) {
        for (const c of node.children) walk(c)
      }
      return
    }
    if (tag === "div") return
    if (node.children) {
      for (const c of node.children) walk(c)
    }
  }

  if (c6Node.children) {
    for (const c of c6Node.children) walk(c)
  }
  flushText()

  const text = parts
    .join("")
    .replace(/\u00A0/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()

  return { text, links, imageUrls, segments }
}

function parseCommentsFromDoc(doc: HtmlNode): GalleryComment[] {
  const cdiv = findFirstById(doc, "cdiv")
  if (!cdiv) return []

  const comments: GalleryComment[] = []
  for (const c1 of findByClass(cdiv, "c1", "div")) {
    const c3 = findFirstByClass(c1, "c3", "div")
    const c6 = findFirstByClass(c1, "c6", "div")
    if (!c3 || !c6) continue

    const idAttr = getAttr(c6, "id") ?? ""
    const id = idAttr.replace(/^comment_/, "") || String(comments.length)

    const c3Raw = textContent(c3).replace(/\u00A0/g, " ")
    const postedMatch = c3Raw.match(/Posted on\s+(.+?)\s+by:\s*(.+)/i)
    const postedAt = postedMatch ? postedMatch[1].trim() : ""
    let author = postedMatch ? postedMatch[2].trim() : ""

    // Prefer explicit `<a>` author text inside c3 if present
    const c3Links = findByTag(c3, "a")
    let authorMemberId: string | undefined
    for (const a of c3Links) {
      const href = getAttr(a, "href") ?? ""
      const uidMatch = href.match(/forums\.e-hentai\.org\/index\.php\?showuser=(\d+)/i)
      if (uidMatch) {
        authorMemberId = uidMatch[1]
        const linkText = trimmedText(a)
        if (linkText) author = linkText
        break
      }
    }
    // Strip trailing contact link text if any
    if (author.includes("  ")) {
      author = author.split("  ")[0].trim()
    }

    const c4 = findFirstByClass(c1, "c4", "div")
    const c5 = findFirstByClass(c1, "c5", "div")
    const isUploader = c4 ? trimmedText(c4).toLowerCase().includes("uploader comment") : false
    const score = c5 ? trimmedText(findFirstByTag(c5, "span") ?? c5) || undefined : undefined

    let isEditable = false
    let isVotable = false
    let votedUp = false
    let votedDown = false

    if (c4) {
      for (const a of findByTag(c4, "a")) {
        const aId = getAttr(a, "id") ?? ""
        const aStyle = getAttr(a, "style") ?? ""
        const aOnclick = getAttr(a, "onclick") ?? ""
        if (aOnclick.includes("edit_comment")) {
          isEditable = true
        }
        if (aId.includes("vote_up")) {
          isVotable = true
          if (aStyle.includes("blue")) votedUp = true
        }
        if (aId.includes("vote_down")) {
          if (aStyle.includes("blue")) votedDown = true
        }
      }
    }

    const body = parseCommentBody(c6)
    comments.push({
      id,
      author: author || "Anonymous",
      authorMemberId,
      postedAt,
      score,
      isUploader,
      isEditable,
      isVotable,
      votedUp,
      votedDown,
      text: body.text,
      links: body.links.length > 0 ? body.links : undefined,
      imageUrls: body.imageUrls.length > 0 ? body.imageUrls : undefined,
      segments: body.segments.length > 0 ? body.segments : undefined,
    })
  }

  return comments
}

function parseScriptCredentials(doc: HtmlNode): { apiUid?: string; apiKey?: string } {
  let apiUid: string | undefined
  let apiKey: string | undefined
  for (const script of findByTag(doc, "script")) {
    const content = textContent(script)
    if (!content) continue
    if (!apiKey) {
      const mKey = content.match(/var\s+apikey\s*=\s*["']([^"']+)["']/i)
      if (mKey) apiKey = mKey[1]
    }
    if (!apiUid) {
      const mUid = content.match(/var\s+apiuid\s*=\s*(\d+)/i)
      if (mUid) apiUid = mUid[1]
    }
    if (apiKey && apiUid) break
  }
  return { apiUid, apiKey }
}

/**
 * Parses a full E-Hentai / ExHentai gallery detail HTML page into `GalleryDetail`.
 */
export function parseGalleryDetailHtml(
  html: string,
  gid: string,
  token: string,
  galleryUrl: string
): GalleryDetail {
  const doc = parseHtml(html)
  const gm = findFirstByClass(doc, "gm", "div")

  if (!gm) {
    // Check for expunged / copyright claim notice inside `.d p`
    const divD = findFirstByClass(doc, "d", "div")
    const reason = divD ? trimmedText(findFirstByTag(divD, "p") ?? divD) : ""
    if (reason) {
      const copyrightMatch = reason.match(/copyright claim by\s+(.+?)\.?\s*Sorry about that\./i)
      if (copyrightMatch) {
        throw new EhApiError("copyrightClaim", `该画廊因版权声明被移除（${copyrightMatch[1].trim()}）。`, {
          detail: reason,
        })
      }
      throw new EhApiError("expunged", `画廊已被移除：${reason}`, { detail: reason })
    }
    const err = parseResponseErrorFromDoc(doc, html)
    if (err) throw err
    throw new EhApiError("parseFailed", "解析画廊详情页面失败。")
  }

  const gd1 = findFirstById(gm, "gd1")
  const gd3 = findFirstById(gm, "gd3")
  const gd4 = findFirstById(gm, "gd4")
  const gd5 = findFirstById(gm, "gd5")
  const gdd = gd3 ? findFirstById(gd3, "gdd") : null
  const gdr = gd3 ? findFirstById(gd3, "gdr") : null
  const gdf = gd3 ? findFirstById(gd3, "gdf") : null

  // Cover URL from `#gd1` style `background:... url(...)` or `<img>`
  let coverUrl: string | undefined
  if (gd1) {
    const styled = findFirst(gd1, (el) => Boolean(getAttr(el, "style") && getAttr(el, "style")!.includes("url(")))
    const style = getAttr(styled ?? gd1, "style") ?? ""
    const m = style.match(/url\((['"]?)([^)'"]+)\1\)/i)
    if (m) coverUrl = m[2].trim()
    if (!coverUrl) {
      const img = findFirstByTag(gd1, "img")
      coverUrl = getAttr(img, "src")?.trim()
    }
  }

  const title = trimmedText(findFirstById(gm, "gn")) || "Untitled"
  const rawJpn = trimmedText(findFirstById(gm, "gj"))
  const jpnTitle = rawJpn.length > 0 ? rawJpn : undefined

  const catRaw = trimmedText(findFirstById(gd3 ?? gm, "gdc"))
  const category = parseCategory(catRaw) ?? "Misc"

  const gdn = findFirstById(gd3 ?? gm, "gdn")
  const uploader = trimmedText(findFirstByTag(gdn, "a") ?? gdn) || "(Disowned)"

  // Info panel (#gdd)
  let postedDate = ""
  let parentUrl: string | null = null
  let visibilityRaw = "Yes"
  let language: string | undefined
  let fileSizeText = ""
  let sizeCount: number | undefined
  let sizeType: string | undefined
  let pageCount = 0
  let favoritedCount = 0

  if (gdd) {
    for (const tr of findByTag(gdd, "tr")) {
      const k = trimmedText(findFirstByClass(tr, "gdt1", "td"))
      const vNode = findFirstByClass(tr, "gdt2", "td")
      const v = trimmedText(vNode)
      if (!k) continue

      if (k.includes("Posted")) {
        postedDate = v
      } else if (k.includes("Parent")) {
        const a = findFirstByTag(vNode, "a")
        const href = getAttr(a, "href")?.trim()
        parentUrl = href && href.startsWith("http") ? href : null
      } else if (k.includes("Visible")) {
        visibilityRaw = v
      } else if (k.includes("Language")) {
        const firstWord = v.split(/\s+/)[0]?.trim()
        if (firstWord) language = firstWord
      } else if (k.includes("File Size")) {
        fileSizeText = v
        const sm = v.match(/([\d.]+)\s*(KiB|MiB|GiB|KB|MB|GB)/i)
        if (sm) {
          sizeCount = parseFloat(sm[1])
          sizeType = sm[2]
        }
      } else if (k.includes("Length")) {
        const pm = v.match(/(\d+)/)
        if (pm) pageCount = parseInt(pm[1], 10)
      } else if (k.includes("Favorited")) {
        if (/never/i.test(v)) favoritedCount = 0
        else if (/once/i.test(v)) favoritedCount = 1
        else {
          const fm = v.match(/(\d+)/)
          if (fm) favoritedCount = parseInt(fm[1], 10)
        }
      }
    }
  }

  // Rating (#gdr)
  const star = gdr ? parseStarRating(gdr) : null
  let textRating: number | null = null
  if (gdr) {
    const label = trimmedText(findFirstById(gdr, "rating_label"))
    if (label) {
      if (/not yet rated/i.test(label)) {
        textRating = 0
      } else {
        const rm = label.match(/([\d.]+)/)
        if (rm) {
          const val = parseFloat(rm[1])
          if (Number.isFinite(val)) textRating = val
        }
      }
    }
  }
  const ratingCount = gdr
    ? parseInt(trimmedText(findFirstById(gdr, "rating_count")), 10) || 0
    : 0
  const rating = textRating ?? (star && !star.hasRated ? star.rating : 0)
  const userRating = star?.hasRated ? star.rating : undefined

  // Favorite status (#gdf)
  const favSlot = gdf ? parseFavoriteSlotFromSprite(gdf) : { index: null, name: null }
  const isFavorited = Boolean(favSlot.name)

  // Torrent count, Archive URL & MPV link (#gd5)
  let torrentCount = 0
  let archiveUrl: string | null = null
  let mpvUrl: string | null = null
  if (gd5) {
    for (const a of findByTag(gd5, "a")) {
      const txt = trimmedText(a)
      const tm = txt.match(/Torrent Download\s*\((\d+)\)/i)
      if (tm) {
        torrentCount = parseInt(tm[1], 10) || 0
      }
      const onclick = getAttr(a, "onclick") ?? ""
      if (!archiveUrl && onclick.includes("archiver.php")) {
        const am = onclick.match(/['"](https?:\/\/[^'"]*archiver\.php[^'"]*)['"]/i)
        if (am) archiveUrl = am[1]
      }
      const href = getAttr(a, "href") ?? ""
      if (href.includes("/mpv/")) {
        mpvUrl = href
      }
    }
  }

  // Also check if `#gdt` links directly to `/mpv/` (when user has MPV enabled on site)
  if (!mpvUrl) {
    const mpvAnchor = findFirst(doc, (el) => el.tag === "a" && (getAttr(el, "href") ?? "").includes("/mpv/"))
    if (mpvAnchor) {
      mpvUrl = getAttr(mpvAnchor, "href") ?? null
    }
  }

  const tagGroups = gd4 ? parseDetailTags(gd4) : []
  const previews = parsePreviewItemsFromDoc(doc)
  const previewUrls: Record<number, string> = {}
  const thumbnailPageUrls: Record<number, string> = {}
  for (const item of previews) {
    previewUrls[item.pageIndex] = item.thumbUrl
    thumbnailPageUrls[item.pageIndex] = item.pageUrl
  }
  const previewPerPage = previews.length > 0 ? previews.length : 40
  const previewPageCount = parsePreviewPageCount(doc, pageCount, previews.length)
  const comments = parseCommentsFromDoc(doc)
  const { apiUid, apiKey } = parseScriptCredentials(doc)
  const visibility = parseVisibility(visibilityRaw)

  return {
    gid,
    token,
    title,
    jpnTitle,
    category,
    uploader,
    rating,
    userRating,
    ratingCount,
    pageCount,
    postedDate,
    coverUrl,
    galleryUrl,
    language,
    isExpunged: !visibility.visible && /expunged/i.test(visibility.reason ?? ""),
    isFavorited,
    favoriteIndex: favSlot.index,
    favoriteName: favSlot.name,
    favoritedCount,
    fileSizeText,
    sizeCount,
    sizeType,
    torrentCount,
    archiveUrl,
    parentUrl,
    visibility,
    tagGroups,
    previews,
    previewUrls,
    thumbnailPageUrls,
    previewPerPage,
    previewPageCount,
    loadedPreviewPages: [0],
    comments,
    apiUid,
    apiKey,
    mpvUrl,
  }
}
