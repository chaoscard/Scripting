import { Navigation, Script } from "scripting"
import { initEhEngine } from "./src/api"
import { setPendingRoute } from "./src/store"
import type { AppTab, StartupRoute } from "./src/types"
import { AppRoot } from "./src/ui/AppRoot"

const VALID_TABS: readonly AppTab[] = [
  "home",
  "search",
  "favorites",
  "history",
  "settings",
]

function parseStartupRoute(
  params?: Record<string, unknown> | null
): StartupRoute | null {
  if (!params || typeof params !== "object") return null

  const rawTab = typeof params.tab === "string" ? params.tab.trim().toLowerCase() : ""
  const tab = VALID_TABS.includes(rawTab as AppTab) ? (rawTab as AppTab) : undefined

  const rawRoute = typeof params.route === "string" ? params.route.trim().toLowerCase() : ""
  const route =
    rawRoute === "detail" || rawRoute === "reader" ? rawRoute : undefined

  const gid = typeof params.gid === "string" && params.gid.trim() ? params.gid.trim() : undefined
  const token =
    typeof params.token === "string" && params.token.trim()
      ? params.token.trim()
      : undefined

  const rawPage = params.page
  const parsedPage =
    typeof rawPage === "number"
      ? rawPage
      : typeof rawPage === "string"
        ? parseInt(rawPage, 10)
        : NaN
  const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : undefined

  const query =
    typeof params.query === "string" && params.query.trim()
      ? params.query.trim()
      : undefined

  if (!tab && !route && !gid && !query) return null

  return {
    tab,
    route,
    gid,
    token,
    page,
    query,
  }
}

async function main() {
  try {
    initEhEngine()

    const initialRoute = parseStartupRoute(
      Script.queryParameters as Record<string, unknown> | undefined
    )
    if (initialRoute) {
      setPendingRoute(initialRoute)
    }

    Script.onResume((details) => {
      const resumeRoute = parseStartupRoute(
        details?.queryParameters as Record<string, unknown> | undefined
      )
      if (resumeRoute) {
        setPendingRoute(resumeRoute)
      }
    })

    Script.enableMinimize()

    await Navigation.present({
      element: <AppRoot initialRoute={initialRoute} />,
      modalPresentationStyle: "fullScreen",
    })
  } catch (err: any) {
    console.error("[Eh-Scripting] Main runtime error:", err?.message ?? err)
    try {
      await console.present()
    } catch {}
  } finally {
    Script.exit()
  }
}

void main()
