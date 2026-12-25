import type {
  FavoritesSortOrder,
  Gallery,
  GalleryCategory,
  GalleryListResult,
  GalleryTagItem,
  PageCursor,
  TagVoteStrength,
} from "../../types"
import { ALL_GALLERY_CATEGORIES } from "../../types"
import {
  findAll,
  findByClass,
  findByTag,
  findFirst,
  findFirstByClass,
  findFirstById,
  findFirstByTag,
  getAttr,
  getClasses,
  hasClass,
  nextElementSibling,
  parseHtml,
  trimmedText,
  type HtmlNode,
} from "../htmlParser"
import { parseGalleryUrl } from "../urlBuilder"
import { parseResponseErrorFromDoc } from "./responseError"

const CATEGORY_SET = new Set<string>(ALL_GALLERY_CATEGORIES)

const FAVORITE_BORDER_COLOR_TO_SLOT: Record<string, number> = {
  "000": 0,
  f00: 1,
  fa0: 2,
  dd0: 3,
  "080": 4,
  "9f4": 5,
  "4bf": 6,
  "00f": 7,
  "508": 8,
  e8e: 9,
}

const TORRENT_ICON_URLS = new Set([
  "https://ehgt.org/g/t.png",
  "https://ehgt.org/g/td.png",
  "https://exhentai.org/img/t.png",
  "https://exhentai.org/img/td.png",
])

export function parseTagVoteStrength(classAttr: string | undefined): TagVoteStrength | undefined {
  if (!classAttr) return undefined
  const parts = classAttr.trim().split(/\s+/)
  if (parts.includes("gtw")) return "weak"
  if (parts.includes("gtl")) return "active"
  if (parts.includes("gt")) return "strong"
  return undefined
}

export function parseCategory(raw: string): GalleryCategory | null {
  const normalized = raw.trim()
  if (CATEGORY_SET.has(normalized)) return normalized as GalleryCategory
  const lower = normalized.toLowerCase()
  for (const cat of ALL_GALLERY_CATEGORIES) {
    if (cat.toLowerCase() === lower) return cat
  }
  return null
}

/**
 * Parses E-Hentai star sprite CSS `background-position` into 0.0..5.0 rating
 * and whether the rating represents the user's own vote (`irr`/`irg`/`irb`).
 */
export function parseStarRating(node: HtmlNode): {
  rating: number
  hasRated: boolean
} | null {
  const irDiv = findFirst(
    node,
    (el) => el.tag === "div" && hasClass(el, "ir") && Boolean(getAttr(el, "style"))
  )
  if (!irDiv) return null
  const style = getAttr(irDiv, "style") ?? ""
  const classes = getClasses(irDiv)
  const hasRated = classes.some((c) => c === "irr" || c === "irg" || c === "irb")

  let rating: number | null = null
  // Order matters: check `-80px` etc. carefully (exact token match before `px`)
  if (/(?:^|[:\s])0px\b/.test(style) || /background-position\s*:\s*0(?:px)?\b/i.test(style)) {
    rating = 5.0
  }
  if (style.includes("-16px")) rating = 4.0
  if (style.includes("-32px")) rating = 3.0
  if (style.includes("-48px")) rating = 2.0
  if (style.includes("-64px")) rating = 1.0
  if (style.includes("-80px")) rating = 0.0

  if (rating === null) return null
  if (style.includes("-21px")) rating = Math.max(0, rating - 0.5)
  return { rating, hasRated }
}

function parseUtcTimestamp(dateStr: string): number | undefined {
  // Format: "YYYY-MM-DD HH:mm" in UTC
  const match = dateStr.trim().match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})/)
  if (!match) return undefined
  const ms = Date.UTC(
    parseInt(match[1], 10),
    parseInt(match[2], 10) - 1,
    parseInt(match[3], 10),
    parseInt(match[4], 10),
    parseInt(match[5], 10)
  )
  return Number.isFinite(ms) ? ms : undefined
}

function parseFavoriteMark(postedNode: HtmlNode | null): {
  favoriteIndex: number | null
  favoriteName: string | null
} {
  if (!postedNode) return { favoriteIndex: null, favoriteName: null }
  const onclick = getAttr(postedNode, "onclick") ?? ""
  const style = getAttr(postedNode, "style") ?? ""
  const title = (getAttr(postedNode, "title") ?? "").trim()
  if (!onclick.includes("popUp") || !title) {
    return { favoriteIndex: null, favoriteName: null }
  }
  const colorMatch = style.match(/border-color\s*:\s*#([0-9a-fA-F]{3,6})/i)
  const slot = colorMatch
    ? (FAVORITE_BORDER_COLOR_TO_SLOT[colorMatch[1].toLowerCase()] ?? null)
    : null
  return { favoriteIndex: slot, favoriteName: title }
}

function extractCoverUrl(node: HtmlNode): string | undefined {
  const imgs = findByTag(node, "img")
  for (const img of imgs) {
    if (getAttr(img, "alt") === "T") continue
    const raw = (getAttr(img, "data-src") || getAttr(img, "src") || "").trim()
    if (!raw || raw.startsWith("data:")) continue
    if (TORRENT_ICON_URLS.has(raw)) continue
    if (raw.includes("/g/t.png") || raw.includes("/g/td.png")) continue
    return raw
  }
  return undefined
}

function extractListTags(node: HtmlNode | null): GalleryTagItem[] {
  if (!node) return []
  const items: GalleryTagItem[] = []
  const divs = findByTag(node, "div")
  for (const div of divs) {
    const cls = getAttr(div, "class") ?? ""
    const classes = cls.trim().split(/\s+/)
    if (!classes.includes("gt") && !classes.includes("gtl") && !classes.includes("gtw")) {
      continue
    }
    const titleAttr = (getAttr(div, "title") ?? "").trim()
    if (!titleAttr) continue

    const colonIdx = titleAttr.indexOf(":")
    let namespace = "misc"
    let name = titleAttr
    if (colonIdx > 0) {
      namespace = titleAttr.slice(0, colonIdx).trim()
      name = titleAttr.slice(colonIdx + 1).trim()
    }
    if (!name) continue

    let backgroundColor: string | undefined
    const style = getAttr(div, "style") ?? ""
    const gradMatch = style.match(/background\s*:\s*radial-gradient\(#([^)]+)\)/i)
    if (gradMatch) {
      const stops = gradMatch[1].split(",#")
      const hex = stops[stops.length - 1]?.trim()
      if (hex && /^[0-9a-fA-F]{6}$/.test(hex)) {
        backgroundColor = `#${hex}`
      }
    }

    items.push({
      namespace,
      name,
      voteStrength: parseTagVoteStrength(cls),
      backgroundColor,
    })
  }
  return items
}

function inferLanguageFromTags(tags: GalleryTagItem[]): string | undefined {
  for (const tag of tags) {
    if (tag.namespace === "language" && tag.name !== "translated" && tag.name !== "rewrite") {
      return tag.name.charAt(0).toUpperCase() + tag.name.slice(1)
    }
  }
  return undefined
}

interface TitleInfo {
  title: string
  galleryUrl: string
  gid: string
  token: string
}

function parseGalleryTitle(node: HtmlNode): TitleInfo | null {
  const candidates = findAll(
    node,
    (el) => (el.tag === "div" || el.tag === "span") && hasClass(el, "glink")
  )
  for (const glink of candidates) {
    const title = trimmedText(glink)
    if (!title) continue
    // Walk up up to 3 ancestors for `<a href="...">`
    let href: string | undefined
    let p = glink.parent
    for (let depth = 0; depth < 3 && p; depth++) {
      if (p.tag === "a" && getAttr(p, "href")) {
        href = getAttr(p, "href")
        break
      }
      p = p.parent
    }
    // Also check if an `<a>` is inside glink
    if (!href) {
      const innerA = findFirstByTag(glink, "a")
      href = getAttr(innerA, "href")
    }
    if (!href) continue
    const parsed = parseGalleryUrl(href)
    if (!parsed) continue
    return {
      title,
      galleryUrl: href,
      gid: parsed.gid,
      token: parsed.token,
    }
  }
  return null
}

function parseUploaderFromRow(row: HtmlNode): string | undefined {
  // Check `<td class="gl4c glhide">` or `<div class="gl3e">` or any `<a href*="uploader">`
  const uploaderLinks = findAll(
    row,
    (el) => el.tag === "a" && (getAttr(el, "href") ?? "").includes("/uploader/")
  )
  if (uploaderLinks.length > 0) {
    const name = trimmedText(uploaderLinks[0])
    if (name) return name
  }
  const divs = findByTag(row, "div")
  for (const d of divs) {
    if (trimmedText(d) === "(Disowned)") return "(Disowned)"
  }
  return undefined
}

interface PanelInfo {
  coverUrl?: string
  category: GalleryCategory
  rating: number
  hasRated: boolean
  postedDate: string
  postedTimestamp?: number
  pageCount: number
  uploader?: string
  isExpunged: boolean
  favoriteIndex: number | null
  favoriteName: string | null
}

function parsePanel(node: HtmlNode): PanelInfo | null {
  const coverUrl = extractCoverUrl(node)
  let category: GalleryCategory | null = null
  let postedDate = ""
  let postedTimestamp: number | undefined
  let pageCount: number | null = null
  let uploader: string | undefined

  const divs = findByTag(node, "div")
  for (const div of divs) {
    const text = trimmedText(div)
    if (!text) continue

    if (!category) {
      const cat = parseCategory(text)
      if (cat) {
        category = cat
        continue
      }
    }

    // Posted date has onclick popUp or matches YYYY-MM-DD HH:mm
    if (!postedDate && /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/.test(text)) {
      const match = text.match(/^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/)
      if (match) {
        postedDate = match[0]
        postedTimestamp = parseUtcTimestamp(postedDate)
      }
    }

    if (pageCount === null) {
      const pm = text.match(/^(\d+)\s+pages?$/i)
      if (pm) {
        pageCount = parseInt(pm[1], 10)
      }
    }

    if (!uploader) {
      const a = findFirstByTag(div, "a")
      if (a && (getAttr(a, "href") ?? "").includes("/uploader/")) {
        uploader = trimmedText(a)
      } else if (text === "(Disowned)") {
        uploader = "(Disowned)"
      }
    }
  }

  const star = parseStarRating(node)
  if (!category || !star) return null

  const postedNode = findFirst(
    node,
    (el) => el.tag === "div" && (getAttr(el, "id") ?? "").startsWith("posted")
  )
  const fav = parseFavoriteMark(postedNode)
  const isExpunged = postedNode ? findFirstByTag(postedNode, "s") !== null : false

  return {
    coverUrl,
    category,
    rating: star.rating,
    hasRated: star.hasRated,
    postedDate: postedDate || "",
    postedTimestamp,
    pageCount: pageCount ?? 0,
    uploader,
    isExpunged,
    favoriteIndex: fav.favoriteIndex,
    favoriteName: fav.favoriteName,
  }
}

function parseDisplayMode(doc: HtmlNode): string | null {
  const container = findFirstById(doc, "dms") ?? findFirstByClass(doc, "searchnav", "div")
  if (!container) return null
  const selects = findByTag(container, "select")
  for (const select of selects) {
    if (!(getAttr(select, "onchange") ?? "").includes("inline_set=dm_")) continue
    const options = findByTag(select, "option")
    for (const opt of options) {
      if (getAttr(opt, "selected") !== undefined) {
        return trimmedText(opt)
      }
    }
  }
  return null
}

function parseMinimalRows(doc: HtmlNode, includeTags: boolean): Gallery[] {
  const galleries: Gallery[] = []
  for (const tr of findByTag(doc, "tr")) {
    const gl2m = findFirstByClass(tr, "gl2m", "td")
    const gl3m = findFirstByClass(tr, "gl3m", "td")
    if (!gl2m || !gl3m) continue
    const panel = parsePanel(tr)
    const titleInfo = parseGalleryTitle(gl3m)
    if (!panel || !titleInfo) continue
    const gltm = findFirstByClass(tr, "gltm", "div")
    const tags = includeTags ? extractListTags(gltm) : []
    galleries.push({
      gid: titleInfo.gid,
      token: titleInfo.token,
      title: titleInfo.title,
      category: panel.category,
      uploader: panel.uploader ?? parseUploaderFromRow(tr),
      rating: panel.rating,
      hasRated: panel.hasRated,
      pageCount: panel.pageCount,
      postedDate: panel.postedDate,
      postedTimestamp: panel.postedTimestamp,
      coverUrl: panel.coverUrl,
      galleryUrl: titleInfo.galleryUrl,
      language: inferLanguageFromTags(tags),
      tags,
      isExpunged: panel.isExpunged,
      favoriteIndex: panel.favoriteIndex,
      favoriteName: panel.favoriteName,
    })
  }
  return galleries
}

function parseCompactRows(doc: HtmlNode): Gallery[] {
  const galleries: Gallery[] = []
  for (const tr of findByTag(doc, "tr")) {
    const gl2c = findFirstByClass(tr, "gl2c", "td")
    const gl3c = findFirstByClass(tr, "gl3c", "td")
    if (!gl2c || !gl3c) continue
    const panel = parsePanel(gl2c) ?? parsePanel(tr)
    const titleInfo = parseGalleryTitle(gl3c)
    if (!panel || !titleInfo) continue
    const tags = extractListTags(gl3c)
    // Compact mode sometimes puts pageCount in gl4c (sibling td)
    let pageCount = panel.pageCount
    if (pageCount === 0) {
      const gl4c = findFirstByClass(tr, "gl4c", "td")
      if (gl4c) {
        const pm = trimmedText(gl4c).match(/(\d+)\s+pages?/i)
        if (pm) pageCount = parseInt(pm[1], 10)
      }
    }
    galleries.push({
      gid: titleInfo.gid,
      token: titleInfo.token,
      title: titleInfo.title,
      category: panel.category,
      uploader: panel.uploader ?? parseUploaderFromRow(tr),
      rating: panel.rating,
      hasRated: panel.hasRated,
      pageCount,
      postedDate: panel.postedDate,
      postedTimestamp: panel.postedTimestamp,
      coverUrl: panel.coverUrl,
      galleryUrl: titleInfo.galleryUrl,
      language: inferLanguageFromTags(tags),
      tags,
      isExpunged: panel.isExpunged,
      favoriteIndex: panel.favoriteIndex,
      favoriteName: panel.favoriteName,
    })
  }
  return galleries
}

function parseExtendedRows(doc: HtmlNode): Gallery[] {
  const galleries: Gallery[] = []
  for (const tr of findByTag(doc, "tr")) {
    const gl3e = findFirstByClass(tr, "gl3e", "div")
    if (!gl3e) continue
    const sibling = nextElementSibling(gl3e) ?? tr
    const panel = parsePanel(tr)
    const titleInfo = parseGalleryTitle(sibling) ?? parseGalleryTitle(tr)
    if (!panel || !titleInfo) continue
    const tags = extractListTags(sibling)
    galleries.push({
      gid: titleInfo.gid,
      token: titleInfo.token,
      title: titleInfo.title,
      category: panel.category,
      uploader: panel.uploader ?? parseUploaderFromRow(tr),
      rating: panel.rating,
      hasRated: panel.hasRated,
      pageCount: panel.pageCount,
      postedDate: panel.postedDate,
      postedTimestamp: panel.postedTimestamp,
      coverUrl: panel.coverUrl,
      galleryUrl: titleInfo.galleryUrl,
      language: inferLanguageFromTags(tags),
      tags,
      isExpunged: panel.isExpunged,
      favoriteIndex: panel.favoriteIndex,
      favoriteName: panel.favoriteName,
    })
  }
  return galleries
}

function parseThumbnailCards(doc: HtmlNode): Gallery[] {
  const galleries: Gallery[] = []
  for (const card of findByClass(doc, "gl1t", "div")) {
    const panel = parsePanel(card)
    const titleInfo = parseGalleryTitle(card)
    if (!panel || !titleInfo) continue
    const gl6t = findFirstByClass(card, "gl6t", "div")
    const tags = extractListTags(gl6t)
    galleries.push({
      gid: titleInfo.gid,
      token: titleInfo.token,
      title: titleInfo.title,
      category: panel.category,
      uploader: panel.uploader,
      rating: panel.rating,
      hasRated: panel.hasRated,
      pageCount: panel.pageCount,
      postedDate: panel.postedDate,
      postedTimestamp: panel.postedTimestamp,
      coverUrl: panel.coverUrl,
      galleryUrl: titleInfo.galleryUrl,
      language: inferLanguageFromTags(tags),
      tags,
      isExpunged: panel.isExpunged,
      favoriteIndex: panel.favoriteIndex,
      favoriteName: panel.favoriteName,
    })
  }
  return galleries
}

function extractQueryParam(href: string | undefined, key: string): string | null {
  if (!href) return null
  const re = new RegExp(`[?&]${key}=([^&#]+)`, "i")
  const m = href.match(re)
  return m ? decodeURIComponent(m[1]) : null
}

export function parsePageCursor(doc: HtmlNode): PageCursor {
  // 1. Classic numeric pagination table (Toplists)
  const ptt = findFirstByClass(doc, "ptt", "table")
  if (ptt) {
    const ptds = findFirstByClass(ptt, "ptds", "td")
    let current = 0
    if (ptds) {
      const text = trimmedText(ptds)
      const dashIdx = text.indexOf("-")
      const parsed = parseInt(dashIdx >= 0 ? text.slice(dashIdx + 1) : text, 10)
      if (Number.isFinite(parsed) && parsed > 0) current = parsed - 1
    }
    let maxPage = current
    for (const a of findByTag(ptt, "a")) {
      const n = parseInt(trimmedText(a), 10)
      if (Number.isFinite(n) && n - 1 > maxPage) {
        maxPage = n - 1
      }
    }
    return {
      currentPage: current,
      totalPages: maxPage + 1,
      hasMore: current < maxPage,
    }
  }

  // 2. Modern cursor pagination (.searchnav with #unext / #uprev or Next/Prev anchors)
  let next: string | null = null
  let prev: string | null = null

  const unext = findFirstById(doc, "unext")
  if (unext && unext.tag === "a") {
    next = extractQueryParam(getAttr(unext, "href"), "next")
  }
  const uprev = findFirstById(doc, "uprev")
  if (uprev && uprev.tag === "a") {
    prev = extractQueryParam(getAttr(uprev, "href"), "prev")
  }

  if (!next && !prev) {
    const searchnav = findFirstByClass(doc, "searchnav", "div")
    if (searchnav) {
      for (const a of findByTag(searchnav, "a")) {
        const txt = trimmedText(a)
        const href = getAttr(a, "href")
        if (!next && txt.includes("Next")) {
          next = extractQueryParam(href, "next")
        }
        if (!prev && txt.includes("Prev")) {
          prev = extractQueryParam(href, "prev")
        }
      }
    }
  }

  return {
    next,
    prev,
    hasMore: Boolean(next),
  }
}

export function parseFavoritesMetadata(doc: HtmlNode): {
  favoriteCounts?: Record<number, number>
  favoriteNames?: Record<number, string>
  sortOrder?: FavoritesSortOrder
} {
  const counts: Record<number, number> = {}
  const names: Record<number, string> = {}
  let foundFolder = false

  // `.fp` boxes on favorites.php have onclick="document.location='...favcat=0'"
  const fps = findByClass(doc, "fp", "div")
  for (const fp of fps) {
    const onclick = getAttr(fp, "onclick") ?? ""
    const catMatch = onclick.match(/favcat=(\d)/)
    if (!catMatch) continue
    const idx = parseInt(catMatch[1], 10)
    if (idx < 0 || idx > 9) continue
    const childDivs = findByTag(fp, "div").filter((d) => d.parent === fp)
    // E-Hentai structure inside `.fp`: [countDiv, iconDiv, nameDiv]
    if (childDivs.length >= 3) {
      const countNum = parseInt(trimmedText(childDivs[0]), 10)
      const folderName = trimmedText(childDivs[2])
      if (Number.isFinite(countNum)) counts[idx] = countNum
      if (folderName) names[idx] = folderName
      foundFolder = true
    }
  }

  let sortOrder: FavoritesSortOrder | undefined
  const searchnav = findFirstByClass(doc, "searchnav", "div")
  if (searchnav) {
    for (const sel of findByTag(searchnav, "select")) {
      if (!(getAttr(sel, "onchange") ?? "").includes("inline_set=fs_")) continue
      for (const opt of findByTag(sel, "option")) {
        if (getAttr(opt, "selected") !== undefined) {
          const val = getAttr(opt, "value")
          if (val === "f") sortOrder = "favoritedTime"
          else if (val === "p") sortOrder = "publishedTime"
        }
      }
    }
  }

  return {
    favoriteCounts: foundFolder ? counts : undefined,
    favoriteNames: foundFolder ? names : undefined,
    sortOrder,
  }
}

function parseTotalResultCount(doc: HtmlNode): number | undefined {
  const searchtext = findFirstByClass(doc, "searchtext", "div")
  if (!searchtext) return undefined
  const text = trimmedText(searchtext)
  const m = text.match(/Found\s+(?:about\s+)?([\d,]+)\s+results?/i)
  if (!m) return undefined
  const n = parseInt(m[1].replace(/,/g, ""), 10)
  return Number.isFinite(n) ? n : undefined
}

/**
 * Parses any E-Hentai / ExHentai gallery list HTML page (Frontpage, Search,
 * Popular, Watched, Favorites, Toplists) across all 5 display modes.
 */
export function parseGalleryListHtml(html: string): GalleryListResult {
  const doc = parseHtml(html)
  const mode = parseDisplayMode(doc)

  let galleries: Gallery[] = []
  switch (mode) {
    case "Minimal":
      galleries = parseMinimalRows(doc, false)
      break
    case "Minimal+":
      galleries = parseMinimalRows(doc, true)
      break
    case "Compact":
      galleries = parseCompactRows(doc)
      break
    case "Extended":
      galleries = parseExtendedRows(doc)
      break
    case "Thumbnail":
      galleries = parseThumbnailCards(doc)
      break
    default:
      // Toplists or custom pages: auto-detect across layouts
      galleries = parseCompactRows(doc)
      if (galleries.length === 0) galleries = parseExtendedRows(doc)
      if (galleries.length === 0) galleries = parseThumbnailCards(doc)
      if (galleries.length === 0) galleries = parseMinimalRows(doc, true)
      break
  }

  if (galleries.length === 0) {
    const err = parseResponseErrorFromDoc(doc, html)
    if (err) throw err
  }

  const cursor = parsePageCursor(doc)
  const favMeta = parseFavoritesMetadata(doc)
  const totalCount = parseTotalResultCount(doc)

  return {
    galleries,
    cursor,
    totalCount,
    favoriteCounts: favMeta.favoriteCounts,
    favoriteNames: favMeta.favoriteNames,
  }
}
