import { EXHENTAI_BASE_URL } from "../config"
import {
  clearCookies,
  getCookies,
  getSettings,
  setCookies,
  setExHentaiAccessible,
  setFavoriteFolderNames,
  updateUserProfile,
} from "../store/appStore"
import type {
  CookieVerificationResult,
  EhCookies,
  GalleryHost,
  UserProfile,
} from "../types"
import { buildCookieHeaderFromCookies, ehFetchText, ehPostForm } from "./client"
import { EhApiError } from "./errors"
import {
  loginFormRequiresCaptcha,
  parseLoginErrorMessage,
  parseResponseErrorFromText,
} from "./parsers/responseError"
import { parseFavoriteFolderNamesHtml, parseForumUserProfileHtml } from "./parsers/userParser"
import {
  buildForumLoginPostUrl,
  buildUConfigUrl,
  buildUserProfileUrl,
} from "./urlBuilder"

/**
 * Parses a raw Cookie string (e.g. copied from browser devtools or WebView `document.cookie`)
 * into structured `EhCookies` fields.
 */
export function parseCookieString(raw: string): Partial<EhCookies> {
  const result: Partial<EhCookies> = {}
  const pairs = raw.split(/[;\n]+/)
  for (const pair of pairs) {
    const eq = pair.indexOf("=")
    if (eq <= 0) continue
    const key = pair.slice(0, eq).trim()
    const val = pair.slice(eq + 1).trim()
    if (!val) continue
    if (
      key === "ipb_member_id" ||
      key === "ipb_pass_hash" ||
      key === "igneous" ||
      key === "sk" ||
      key === "hath_perks" ||
      key === "nw"
    ) {
      result[key] = val
    }
  }
  return result
}

/**
 * Imports cookies (from manual editor, pasted Cookie string, or WebView login) and saves to store.
 */
export function applyCookies(input: Partial<EhCookies> | string): EhCookies {
  const parsed = typeof input === "string" ? parseCookieString(input) : input
  const state = setCookies(parsed)
  return state.cookies
}

/**
 * Contacts ExHentai with `ipb_member_id` + `ipb_pass_hash` to obtain a fresh `igneous` cookie.
 */
export async function fetchIgneousCookie(
  cookiesOverride?: Partial<EhCookies>
): Promise<string | null> {
  const cookies = { ...getCookies(), ...(cookiesOverride ?? {}) }
  if (!cookies.ipb_member_id || !cookies.ipb_pass_hash) return null

  const header = buildCookieHeaderFromCookies(
    {
      ipb_member_id: cookies.ipb_member_id,
      ipb_pass_hash: cookies.ipb_pass_hash,
      sk: cookies.sk,
      nw: "1",
    },
    "exhentai"
  )

  try {
    const res = await ehFetchText(`${EXHENTAI_BASE_URL}/`, {
      host: "exhentai",
      cookieOverride: header,
      retries: 0,
      persistResponseCookies: false,
    })
    const ig = res.extractedCookies.igneous
    if (ig && ig !== "mystery" && ig !== "expired") {
      setCookies({ igneous: ig })
      setExHentaiAccessible(true)
      return ig
    }
    // Even if Set-Cookie wasn't re-issued, getting valid HTML means ExHentai is accessible
    if (res.text.includes("id=\"nb\"") || res.text.includes("gl1")) {
      setExHentaiAccessible(true)
      return cookies.igneous || null
    }
  } catch (err) {
    if (err instanceof EhApiError && err.code === "exHentaiDenied") {
      setExHentaiAccessible(false)
    }
  }
  return null
}

/**
 * Fetches display name & avatar from E-Hentai forums profile page.
 */
export async function fetchUserProfile(uid?: string): Promise<Partial<UserProfile>> {
  const memberId = (uid ?? getCookies().ipb_member_id).trim()
  if (!memberId) return {}

  const res = await ehFetchText(buildUserProfileUrl(memberId), {
    host: "ehentai",
    retries: 1,
  })
  const parsed = parseForumUserProfileHtml(res.text)
  if (parsed.displayName || parsed.avatarUrl) {
    updateUserProfile(parsed)
  }
  return parsed
}

/**
 * Fetches custom favorite folder names (0..9) from `uconfig.php`.
 */
export async function fetchFavoriteFolderNames(
  host: GalleryHost = getSettings().host
): Promise<Record<number, string> | null> {
  const res = await ehFetchText(buildUConfigUrl(host), {
    host,
    retries: 1,
  })
  const names = parseFavoriteFolderNamesHtml(res.text)
  if (names) {
    setFavoriteFolderNames(names)
  }
  return names
}

/**
 * Verifies current (or supplied) cookies against E-Hentai/ExHentai, refreshes `igneous` if
 * missing, loads displayName + custom favorite folder names, and returns a structured verdict.
 */
export async function verifyCookies(
  host: GalleryHost = getSettings().host,
  cookiesOverride?: Partial<EhCookies>
): Promise<CookieVerificationResult> {
  const cookies: EhCookies = {
    ...getCookies(),
    ...(cookiesOverride ?? {}),
  }

  if (!cookies.ipb_member_id.trim() || !cookies.ipb_pass_hash.trim()) {
    return {
      valid: false,
      host,
      message: "缺少 ipb_member_id 或 ipb_pass_hash。",
    }
  }

  // Persist supplied override before verifying if provided
  if (cookiesOverride) {
    setCookies(cookies)
  }

  // 1. Verify E-Hentai session via uconfig.php (returns favsel when logged in, bounce_login otherwise)
  let ehValid = false
  let favNames: Record<number, string> | null = null
  try {
    const res = await ehFetchText(buildUConfigUrl("ehentai"), {
      host: "ehentai",
      cookieOverride: cookies,
      retries: 1,
    })
    const err = parseResponseErrorFromText(res.text)
    if (!err || err.code !== "loginRequired") {
      favNames = parseFavoriteFolderNamesHtml(res.text)
      ehValid = Boolean(favNames) || res.text.includes("profile_set")
    }
  } catch (err) {
    return {
      valid: false,
      host,
      memberId: cookies.ipb_member_id,
      message: err instanceof Error ? err.message : "验证请求失败。",
    }
  }

  if (!ehValid) {
    return {
      valid: false,
      host,
      memberId: cookies.ipb_member_id,
      exHentaiAccessible: false,
      message: "Cookie 无效或已过期，请重新登录或核对 ipb_member_id / ipb_pass_hash。",
    }
  }

  if (favNames) {
    setFavoriteFolderNames(favNames)
  }

  // 2. Fetch forum profile name & avatar (non-fatal)
  let displayName: string | undefined
  try {
    const profile = await fetchUserProfile(cookies.ipb_member_id)
    displayName = profile.displayName
  } catch {}

  // 3. Check ExHentai accessibility (attempt igneous fetch if missing or host === "exhentai")
  let exAccessible = false
  const currentIgneous = getCookies().igneous.trim()
  if (
    currentIgneous &&
    currentIgneous !== "mystery" &&
    currentIgneous !== "expired"
  ) {
    try {
      const exRes = await ehFetchText(buildUConfigUrl("exhentai"), {
        host: "exhentai",
        retries: 0,
      })
      exAccessible = exRes.text.includes("profile_set") || exRes.text.includes("favsel")
    } catch {
      exAccessible = false
    }
  } else {
    const fetchedIg = await fetchIgneousCookie(getCookies())
    exAccessible = Boolean(fetchedIg)
  }
  setExHentaiAccessible(exAccessible)

  if (host === "exhentai" && !exAccessible) {
    return {
      valid: true,
      host,
      displayName,
      memberId: cookies.ipb_member_id,
      exHentaiAccessible: false,
      message: "E-Hentai 验证成功，但当前账号无法访问 ExHentai（缺少有效 igneous）。",
    }
  }

  return {
    valid: true,
    host,
    displayName,
    memberId: cookies.ipb_member_id,
    exHentaiAccessible: exAccessible,
    message: exAccessible
      ? `验证成功（${displayName || cookies.ipb_member_id}），表站与里站均可用。`
      : `E-Hentai 验证成功（${displayName || cookies.ipb_member_id}）。`,
  }
}

/**
 * Direct forum credential login (mirrors EhPanda `LoginRequest`).
 * Note: E-Hentai forums frequently enable Cloudflare Turnstile CAPTCHA; when detected,
 * throws `EhApiError("loginCaptchaRequired")` so UI can direct the user to WebView/Cookie login.
 */
export async function loginWithCredentials(
  username: string,
  password: string
): Promise<CookieVerificationResult> {
  const user = username.trim()
  if (!user || !password) {
    throw new EhApiError("loginRejected", "请输入用户名和密码。")
  }

  const res = await ehPostForm(
    buildForumLoginPostUrl(),
    {
      b: "d",
      bt: "1-1",
      CookieDate: "1",
      UserName: user,
      PassWord: password,
      ipb_login_submit: "Login!",
    },
    {
      host: "ehentai",
      cookieOverride: "",
      persistResponseCookies: false,
    }
  )

  const siteErr = parseResponseErrorFromText(res.text)
  if (siteErr && siteErr.code !== "loginRequired") {
    throw siteErr
  }

  if (loginFormRequiresCaptcha(res.text)) {
    throw new EhApiError(
      "loginCaptchaRequired",
      "论坛登录需要完成人机验证，请使用网页登录或手动导入 Cookie。"
    )
  }

  const forumMsg = parseLoginErrorMessage(res.text)
  if (forumMsg) {
    throw new EhApiError("loginRejected", `登录被拒绝：${forumMsg}`)
  }

  const memberId = res.extractedCookies.ipb_member_id
  const passHash = res.extractedCookies.ipb_pass_hash
  if (!memberId || !passHash) {
    throw new EhApiError(
      "loginRejected",
      "未获取到登录凭证，请检查账号密码或改用网页/Cookie 登录。"
    )
  }

  setCookies({
    ipb_member_id: memberId,
    ipb_pass_hash: passHash,
    ...(res.extractedCookies.igneous ? { igneous: res.extractedCookies.igneous } : {}),
  })

  return verifyCookies(getSettings().host)
}

export function signOut(): void {
  clearCookies()
}
