import { useEffect, useState } from "scripting"
import { Script, ZStack } from "scripting"
import { RootView } from "./src/ui/appRoot"
import { PermissionGateView } from "./src/ui/components/PermissionGateView"
import { getPreferredColorScheme, onSettingsChanged } from "./src/store/settings"
import {
  bootstrapStorage,
  startBackgroundServices,
  stopBackgroundServices,
  flushAllCaches,
  seedIfRoute,
} from "./src/bootstrap"
import { hasCompletedPermissionGuide } from "./src/platform/permissions"
import { triggerResumeSync } from "./src/store/historySync"
import { abortAllAITasks } from "./src/api/aiService"
import { requestPixivRoute } from "./src/store/routeNavigation"
import { useIsFullScreen } from "./src/ui/FullScreenState"
import { DownloadTaskManager } from "./src/downloader/downloadTaskManager"

async function prepareHomeApp() {
  const startupRoute =
    (Script.queryParameters?.route as string | undefined) ||
    (Script.widgetParameter
      ? (Script.widgetParameter.includes(":") ? Script.widgetParameter : `illust:${Script.widgetParameter}`)
      : null)
  if (startupRoute && typeof startupRoute === "string") {
    seedIfRoute(startupRoute)
    requestPixivRoute(startupRoute)
  }
  await bootstrapStorage()
  startBackgroundServices()
}

// 已完成权限引导时，沿用顶层极速预热；未完成时交由 PermissionGateView 在用户同意后初始化
if (hasCompletedPermissionGuide()) {
  prepareHomeApp().catch(() => {})
}

function HomeScreenMainContent() {
  const isFull = useIsFullScreen()
  const [preferredColorScheme, setPreferredColorScheme] = useState(() =>
    getPreferredColorScheme()
  )

  useEffect(() => {
    return onSettingsChanged(() => {
      setPreferredColorScheme(getPreferredColorScheme())
    })
  }, [])

  useEffect(() => {
    // 监听 Home Tab 切换事件
    const unsubscribeHomeTab = Script.onHomeTabEvent((event) => {
      switch (event) {
        case "selected":
          // 切回首页 Tab：触发轻量增量同步
          triggerResumeSync()
          break
        case "reselected":
          // 再次点击首页 Tab：保持原生交互
          break
        case "deselected":
          // 切离首页 Tab：暂停耗时任务并立即将缓存落盘
          abortAllAITasks()
          flushAllCaches()
          break
      }
    })

    // 监听从小组件或外部深度链接唤醒
    const unsubscribeResume = Script.onResume((details) => {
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

    return () => {
      unsubscribeHomeTab()
      unsubscribeResume()
      stopBackgroundServices()
      flushAllCaches()
    }
  }, [])

  return (
    <ZStack
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      tabBarVisibility={isFull ? "hidden" : "visible"}
      preferredColorScheme={preferredColorScheme}
      environments={{ colorScheme: preferredColorScheme }}
    >
      <RootView />
    </ZStack>
  )
}

export default function HomeScreenEntry() {
  const [needGate] = useState(() => !hasCompletedPermissionGuide())

  if (needGate) {
    return (
      <PermissionGateView
        onPrepareApp={prepareHomeApp}
        renderApp={() => <HomeScreenMainContent />}
      />
    )
  }

  return <HomeScreenMainContent />
}
