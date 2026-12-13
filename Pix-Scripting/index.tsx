import { Navigation, Script } from "scripting"
import { RootView } from "./src/ui/appRoot"
import { PermissionGuidePresenter } from "./src/ui/components/PermissionGuideSheet"
import {
  bootstrapStorage,
  cleanupAppResources,
  flushAllCaches,
  seedIfRoute,
  startBackgroundServices,
} from "./src/bootstrap"
import {
  hasCompletedPermissionGuide,
  markPermissionGuideCompleted,
  requestAllScriptPermissions,
} from "./src/platform/permissions"
import { triggerResumeSync } from "./src/store/historySync"
import { requestPixivRoute } from "./src/store/routeNavigation"
import { DownloadTaskManager } from "./src/downloader/downloadTaskManager"

async function main() {
  let appStarted = false
  try {
    const startupRoute =
      (Script.queryParameters?.route as string | undefined) ||
      (Script.widgetParameter
        ? (Script.widgetParameter.includes(":") ? Script.widgetParameter : `illust:${Script.widgetParameter}`)
        : null)

    Script.onResume((details) => {
      const resumeRoute =
        (details.queryParameters?.route as string | undefined) ||
        (details.widgetParameter
          ? (details.widgetParameter.includes(":") ? details.widgetParameter : `illust:${details.widgetParameter}`)
          : null)
      if (resumeRoute && typeof resumeRoute === "string") {
        seedIfRoute(resumeRoute)
        requestPixivRoute(resumeRoute)
      }
      try {
        DownloadTaskManager.checkPendingSignals()
      } catch {}
      triggerResumeSync()
    })
    Script.onMinimize(() => {
      flushAllCaches()
    })

    const completedGuide = hasCompletedPermissionGuide()
    console.log("[Boot] hasCompletedPermissionGuide:", completedGuide)
    if (!completedGuide) {
      const agreed = await Navigation.present<boolean>({
        element: <PermissionGuidePresenter />,
        modalPresentationStyle: "fullScreen",
        modalTransitionStyle: "crossDissolve",
      })
      console.log("[Boot] permission guide result:", agreed)
      if (agreed !== true) {
        return
      }

      const granted = await requestAllScriptPermissions()
      if (granted.includes("fileSystem")) {
        markPermissionGuideCompleted()
      } else {
        try {
          await Dialog.alert({
            title: "文件权限未开启",
            message:
              "未获取到文件读写权限（若此前选择过「拒绝」，系统不会再次弹窗）。请前往 Scripting「设置 → 脚本权限 → Pix-Scripting」手动开启后重试。",
          })
        } catch {}
        return
      }
    }

    if (startupRoute && typeof startupRoute === "string") {
      seedIfRoute(startupRoute)
      requestPixivRoute(startupRoute)
    }
    await bootstrapStorage()
    startBackgroundServices()
    appStarted = true

    Script.enableMinimize()

    await Navigation.present({
      element: <RootView />,
      modalPresentationStyle: "fullScreen",
    })
  } catch (e: any) {
    console.error("Main app runtime error:", e)
    try {
      await console.present()
    } catch {}
  } finally {
    if (appStarted) {
      cleanupAppResources()
    }
    Script.exit()
  }
}

main()
