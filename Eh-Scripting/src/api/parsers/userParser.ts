import { DEFAULT_FAVORITE_FOLDER_NAMES } from "../../config"
import {
  findByClass,
  findByTag,
  findFirstById,
  getAttr,
  parseHtml,
  trimmedText,
} from "../htmlParser"

export interface ParsedUserForumInfo {
  displayName?: string
  avatarUrl?: string
}

/**
 * Parses displayName & avatarUrl from `https://forums.e-hentai.org/index.php?showuser=<uid>`.
 */
export function parseForumUserProfileHtml(html: string): ParsedUserForumInfo {
  const doc = parseHtml(html)
  const tables = findByClass(doc, "ipbtable", "table")

  let displayName: string | undefined
  let avatarUrl: string | undefined

  for (const table of tables) {
    const profileName = findFirstById(table, "profilename")
    if (!profileName) continue
    const nameText = trimmedText(profileName)
    if (nameText) displayName = nameText

    for (const img of findByTag(table, "img")) {
      const src = (getAttr(img, "src") ?? "").trim()
      if (src.includes("forums.e-hentai.org/uploads")) {
        avatarUrl = src
        break
      }
    }
    if (displayName) break
  }

  return { displayName, avatarUrl }
}

/**
 * Parses custom favorite folder names (0..9) from `<host>/uconfig.php` (`#favsel`).
 */
export function parseFavoriteFolderNamesHtml(html: string): Record<number, string> | null {
  const doc = parseHtml(html)
  const favsel = findFirstById(doc, "favsel")
  if (!favsel) return null

  const names: Record<number, string> = { ...DEFAULT_FAVORITE_FOLDER_NAMES }
  let found = 0

  for (const input of findByTag(favsel, "input")) {
    const nameAttr = getAttr(input, "name") ?? ""
    const valAttr = (getAttr(input, "value") ?? "").trim()
    const m = nameAttr.match(/^favorite_(\d)$/)
    if (!m) continue
    const idx = parseInt(m[1], 10)
    if (idx >= 0 && idx <= 9) {
      names[idx] = valAttr || DEFAULT_FAVORITE_FOLDER_NAMES[idx]
      found += 1
    }
  }

  return found > 0 ? names : null
}
