/**
 * Unified barrel for Eh-Scripting's API, Parser, Auth, Tag Translation,
 * Image Cache, and Offline Download engines.
 */

import { reconcileDownloadsOnStartup } from "../downloader/downloadManager"
import { initImageEngine } from "../image/imageCache"
import { initTagTranslator } from "./tagTranslator"

export * from "./errors"
export * from "./urlBuilder"
export * from "./htmlParser"
export * from "./client"
export * from "./auth"
export * from "./galleries"
export * from "./detail"
export * from "./reader"
export * from "./tagTranslator"

export { parseGalleryListHtml, parsePageCursor, parseFavoritesMetadata, parseCategory, parseStarRating } from "./parsers/listParser"
export { parseGalleryDetailHtml, parsePreviewItemsHtml, parsePreviewItemsFromDoc } from "./parsers/detailParser"
export { parseNormalImagePageHtml, parseMpvHtml, parseMpvDispatchJson } from "./parsers/imageParser"
export { parseForumUserProfileHtml, parseFavoriteFolderNamesHtml } from "./parsers/userParser"
export {
  parseResponseErrorFromDoc,
  parseResponseErrorFromText,
  parseBanIntervalText,
  parseLoginErrorMessage,
  loginFormRequiresCaptcha,
  isSadPandaResponse,
} from "./parsers/responseError"

let engineBooted = false

/**
 * Bootstraps the engine subsystems at app launch:
 * 1. Registers the authenticated LRU disk image cache into `src/platform/cache.ts`
 * 2. Loads cached EhTagTranslation DB (plus built-in ZH fallback) and registers into `src/store/`
 * 3. Reconciles any interrupted offline gallery downloads
 *
 * Idempotent and synchronous — safe to call from `index.tsx` before presenting `AppRoot`.
 */
export function initEhEngine(): void {
  if (engineBooted) return
  engineBooted = true
  initImageEngine()
  initTagTranslator()
  reconcileDownloadsOnStartup()
}
