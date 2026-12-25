import { EhApiError } from "../errors"
import {
  findFirst,
  findFirstByClass,
  findFirstByTag,
  getAttr,
  trimmedText,
  type HtmlNode,
} from "../htmlParser"

function looksLikeGalleryDetailMarkup(lowerHtml: string): boolean {
  return (
    lowerHtml.includes('id="gd1"') ||
    lowerHtml.includes("id='gd1'") ||
    lowerHtml.includes('id="gdt"') ||
    lowerHtml.includes("id='gdt'") ||
    lowerHtml.includes('id="taglist"') ||
    lowerHtml.includes("id='taglist'") ||
    lowerHtml.includes("gallerypopups.php") ||
    lowerHtml.includes("api.e-hentai.org/api.php") ||
    lowerHtml.includes("api.exhentai.org/api.php")
  )
}

export function parseBanIntervalText(text: string): string | null {
  const idx = text.indexOf("The ban expires in ")
  if (idx === -1) return null
  const tail = text.slice(idx + "The ban expires in ".length).trim()
  const sentence = tail.split(/[.!\n]/)[0]?.trim()
  return sentence || tail.slice(0, 80)
}

/**
 * Inspects raw response text for known E-Hentai / ExHentai error walls (IP ban,
 * sad panda / kokomade, image viewing limits, login bounce, gallery not found).
 */
export function parseResponseErrorFromText(content: string): EhApiError | null {
  if (!content) return null
  const banInfo = parseBanIntervalText(content)
  if (banInfo) {
    return new EhApiError("ipBanned", `当前 IP 已被临时封禁，解封剩余：${banInfo}`, {
      detail: banInfo,
    })
  }

  const lower = content.toLowerCase()

  if (
    lower.includes("kokomade.jpg") ||
    lower.includes("access to exhentai.org is restricted")
  ) {
    return new EhApiError(
      "exHentaiDenied",
      "无法访问 ExHentai，请检查登录 Cookie（ipb_member_id / ipb_pass_hash / igneous）或切换至 E-Hentai。"
    )
  }

  if (
    lower.includes("you have exceeded your image viewing limits") ||
    lower.includes("you have reached the image limit, and do not have sufficient gp")
  ) {
    return new EhApiError(
      "imageLimitReached",
      "已达到图片浏览配额上限，请稍后再试或在 E-Hentai 重置配额。"
    )
  }

  if (lower.includes("gallery not available")) {
    return null
  }

  if (lower.includes("bounce_login.php") && !looksLikeGalleryDetailMarkup(lower)) {
    return new EhApiError("loginRequired", "此页面需要登录 E-Hentai 账号后访问。")
  }

  if (lower.includes("gallery not found") || lower.includes("key missing")) {
    return new EhApiError("notFound", "画廊不存在或密钥已失效。")
  }

  if (lower.includes("invalid page") || lower.includes("keep trying")) {
    return new EhApiError("notFound", "请求的页面无效。")
  }

  return null
}

/**
 * Inspects a parsed HTML document for known E-Hentai / ExHentai error walls.
 */
export function parseResponseErrorFromDoc(doc: HtmlNode, rawHtml?: string): EhApiError | null {
  // Check kokomade placeholder image (ExHentai denial)
  const kokomadeImg = findFirst(
    doc,
    (el) => el.tag === "img" && (getAttr(el, "src") ?? "").toLowerCase().includes("kokomade.jpg")
  )
  if (kokomadeImg) {
    return new EhApiError(
      "exHentaiDenied",
      "无法访问 ExHentai，请检查登录 Cookie（igneous）或切换至 E-Hentai。"
    )
  }

  const candidates: string[] = []
  const titleText = trimmedText(findFirstByTag(doc, "title"))
  if (titleText) candidates.push(titleText)

  const h1Text = trimmedText(findFirstByTag(doc, "h1"))
  if (h1Text) candidates.push(h1Text)

  const divD = findFirstByClass(doc, "d", "div")
  if (divD) {
    const pText = trimmedText(findFirstByTag(divD, "p")) || trimmedText(divD)
    if (pText) candidates.push(pText)
  }

  const body = findFirstByTag(doc, "body")
  const bodyText = trimmedText(body)
  if (bodyText && bodyText.length <= 1200) {
    candidates.push(bodyText)
  }

  for (const c of candidates) {
    const err = parseResponseErrorFromText(c)
    if (err) return err
  }

  if (rawHtml && rawHtml.length <= 4096) {
    return parseResponseErrorFromText(rawHtml)
  }

  return null
}

/**
 * Checks whether an empty ExHentai response body (0 bytes or tiny GIF / sad panda)
 * indicates missing/invalid igneous access.
 */
export function isSadPandaResponse(contentType: string | null, byteLength: number): boolean {
  const ct = (contentType ?? "").toLowerCase()
  if (ct.startsWith("image/")) return true
  if (byteLength === 0) return true
  return false
}

export function loginFormRequiresCaptcha(html: string): boolean {
  return html.includes("cf-turnstile") || html.includes("challenges.cloudflare.com/turnstile")
}

export function parseLoginErrorMessage(html: string): string | null {
  const labelPattern = /<[a-zA-Z][^>]*class\s*=\s*["'][^"']*(?:pformstrip|formsubtitle)[^"']*["'][^>]*>([^<]*)/gi
  const markers = ["the error returned was", "the following errors were found"]
  let match: RegExpExecArray | null

  while ((match = labelPattern.exec(html)) !== null) {
    const labelText = (match[1] ?? "").toLowerCase()
    const matched = markers.some((m) => labelText.includes(m))
    if (!matched) continue
    const afterLabel = html.slice(match.index + match[0].length, match.index + match[0].length + 600)
    const stripped = afterLabel
      .replace(/<[^>]+>/g, "\n")
      .replace(/&nbsp;/gi, " ")
    const firstLine = stripped
      .split("\n")
      .map((line) => line.replace(/^[:\s]+|[:\s]+$/g, ""))
      .find((line) => line.length > 0)
    if (firstLine) {
      return firstLine.slice(0, 200)
    }
  }
  return null
}
