import {
  Button,
  ProgressView,
  Script,
  Text,
  VStack,
  ZStack,
  useEffect,
  useRef,
  useState,
  type Color,
  type VirtualNode,
} from "scripting"
import {
  hasFileSystemAccessNow,
  markPermissionGuideCompleted,
  requestAllScriptPermissions,
} from "../../platform/permissions"
import { triggerStandardHaptic } from "../../platform/haptics"
import { getCachedCustomTint } from "../../store/settings"
import { DreamyFluidBackground } from "./DreamyBackground"
import { PermissionGuideSheet } from "./PermissionGuideSheet"
import { getSessionBrandFont } from "./brandFont"
import { shadowText } from "./shadow"

type GatePhase = "guide" | "idle" | "requesting" | "denied" | "preparing" | "ready"

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * 首次进入首页模式的权限引导承接层
 *
 * - 遵循 home_screen_default_ui 生命周期约束：绝不调用 Script.exit()，避免首页 Tab 永久卡死。
 * - 将说明 Sheet 隔离在独立零尺寸宿主节点，并等待 onChanged(false) 确认退场完成后再调用
 *   Script.requestAccess，规避 iOS Modal 并发冲突。
 * - 若未获批文件权限，停留在引导页支持直接重试或从「设置 → 脚本权限」手动开启后切回自动进入。
 */
export function PermissionGateView(props: {
  onPrepareApp: () => Promise<void>
  renderApp: () => VirtualNode
}) {
  const { onPrepareApp, renderApp } = props
  const [phase, setPhase] = useState<GatePhase>("guide")
  const [showSheet, setShowSheet] = useState(false)
  const [sheetSeq, setSheetSeq] = useState(0)
  const showSheetRef = useRef(false)
  const handlingRef = useRef(false)
  const mountedRef = useRef(true)
  const phaseRef = useRef<GatePhase>("guide")
  const dismissResolverRef = useRef<(() => void) | null>(null)
  const customTint = getCachedCustomTint() as Color | undefined
  const buttonTint: Color = customTint ?? "systemBlue"

  phaseRef.current = phase

  const resolveSheetDismissed = () => {
    const resolver = dismissResolverRef.current
    if (resolver) {
      dismissResolverRef.current = null
      resolver()
    }
  }

  const waitForSheetDismiss = (): Promise<void> => {
    if (!showSheetRef.current) {
      return Promise.resolve()
    }
    return new Promise((resolve) => {
      let done = false
      const finish = () => {
        if (done) return
        done = true
        clearTimeout(fallbackTimer)
        if (dismissResolverRef.current === finish) {
          dismissResolverRef.current = null
        }
        resolve()
      }
      const fallbackTimer = setTimeout(finish, 700)
      dismissResolverRef.current = finish
      showSheetRef.current = false
      setShowSheet(false)
    })
  }

  const finishAndEnterApp = async () => {
    if (!mountedRef.current) return
    setPhase("preparing")
    try {
      await onPrepareApp()
    } catch (e: any) {
      console.log("[PermissionGate] prepareApp error:", e?.message ?? e)
    }
    if (mountedRef.current) {
      setPhase("ready")
    }
  }

  useEffect(() => {
    mountedRef.current = true
    console.log(`[PermissionGate] mounted env=${String(Script.env)}, scheduling guide sheet`)
    const timer = setTimeout(() => {
      if (mountedRef.current && !handlingRef.current && phaseRef.current === "guide") {
        showSheetRef.current = true
        setShowSheet(true)
        console.log("[PermissionGate] guide sheet presented")
      }
    }, 260)

    const offHomeTab =
      typeof Script.onHomeTabEvent === "function"
        ? Script.onHomeTabEvent((event) => {
            if (event !== "selected") return
            if (handlingRef.current || phaseRef.current === "ready" || phaseRef.current === "preparing") {
              return
            }
            if (hasFileSystemAccessNow()) {
              console.log("[PermissionGate] fileSystem granted externally, entering app")
              handlingRef.current = true
              showSheetRef.current = false
              setShowSheet(false)
              markPermissionGuideCompleted()
              void finishAndEnterApp()
            }
          })
        : () => {}

    return () => {
      mountedRef.current = false
      clearTimeout(timer)
      resolveSheetDismissed()
      offHomeTab()
    }
  }, [])

  const runPermissionRequest = async (fromSheet: boolean) => {
    if (handlingRef.current) return
    handlingRef.current = true
    try {
      if (fromSheet) {
        const dismissStart = Date.now()
        await waitForSheetDismiss()
        console.log(
          `[PermissionGate] guide sheet dismissed in ${Date.now() - dismissStart}ms, waiting settle`
        )
        // 等待 UIKit 底层 presentedViewController 动画完全释放后再触发原生权限弹窗
        await delay(300)
      }
      if (!mountedRef.current) return
      setPhase("requesting")
      console.log(
        `[PermissionGate] calling requestAllScriptPermissions (fromSheet=${fromSheet}, env=${String(Script.env)})`
      )
      const granted = await requestAllScriptPermissions()
      if (!mountedRef.current) return

      if (granted.includes("fileSystem") || hasFileSystemAccessNow()) {
        markPermissionGuideCompleted()
        await finishAndEnterApp()
        return
      }

      handlingRef.current = false
      setPhase("denied")
      try {
        await Dialog.alert({
          title: "文件权限未开启",
          message:
            "未获取到文件读写权限（若此前选择过「拒绝」，或当前模式未弹出授权窗口，请前往 Scripting「设置 → 脚本权限 → Pix-Scripting」手动开启，或先从脚本列表运行一次完成授权）。",
        })
      } catch {}
    } catch (e: any) {
      console.log("[PermissionGate] runPermissionRequest error:", e?.message ?? e)
      handlingRef.current = false
      if (mountedRef.current) {
        setPhase("denied")
      }
    }
  }

  const handleAgree = () => {
    console.log("[PermissionGate] user agreed from guide sheet")
    void runPermissionRequest(true)
  }

  const handleDirectRequest = () => {
    triggerStandardHaptic("light")
    console.log("[PermissionGate] user tapped direct request button")
    void runPermissionRequest(false)
  }

  const handleOpenGuide = () => {
    if (handlingRef.current) return
    triggerStandardHaptic("light")
    setSheetSeq((v) => v + 1)
    showSheetRef.current = true
    setShowSheet(true)
    setPhase("guide")
  }

  const handleSkip = () => {
    if (handlingRef.current) return
    showSheetRef.current = false
    setShowSheet(false)
    setPhase("idle")
    console.log("[PermissionGate] user closed guide sheet, staying in home gate")
  }

  if (phase === "ready") {
    return renderApp()
  }

  return (
    <ZStack
      alignment="center"
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      ignoresSafeArea={true}
      background="systemBackground"
    >
      <DreamyFluidBackground />

      <VStack
        alignment="center"
        spacing={20}
        frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "center" }}
        padding={32}
      >
        <Text
          font={{ name: getSessionBrandFont(), size: 38 }}
          fontWeight="heavy"
          foregroundStyle="white"
          shadow={shadowText}
          lineLimit={1}
          minScaleFactor={0.6}
        >
          Pix-Scripting
        </Text>

        {phase === "requesting" || phase === "preparing" ? (
          <VStack spacing={10} alignment="center" padding={{ top: 8 }}>
            <ProgressView progressViewStyle="circular" />
            <Text
              font="footnote"
              foregroundStyle="rgba(255, 255, 255, 0.85)"
            >
              {phase === "requesting" ? "正在申请脚本权限…" : "正在准备环境…"}
            </Text>
          </VStack>
        ) : phase === "idle" || phase === "denied" ? (
          <VStack spacing={12} alignment="center" padding={{ top: 8 }} frame={{ maxWidth: 320 }}>
            <Text
              font="footnote"
              foregroundStyle="rgba(255, 255, 255, 0.85)"
              multilineTextAlignment="center"
            >
              {phase === "denied"
                ? "未获取到必要的文件权限。可重试申请，或在「设置 → 脚本权限」开启后切回本页。"
                : "授予必要权限后即可进入 Pix-Scripting。"}
            </Text>
            <Button
              key="permission-gate-direct-request"
              action={handleDirectRequest}
              buttonStyle="glassProminent"
              tint={buttonTint}
              controlSize="large"
              frame={{ maxWidth: "infinity" }}
            >
              <Text font="headline" fontWeight="bold" foregroundStyle="white">
                {phase === "denied" ? "重新申请权限" : "同意并申请权限"}
              </Text>
            </Button>
            <Button
              key="permission-gate-open-guide"
              action={handleOpenGuide}
              buttonStyle="glass"
              controlSize="regular"
            >
              <Text font="subheadline" foregroundStyle="white">
                查看权限说明
              </Text>
            </Button>
          </VStack>
        ) : null}
      </VStack>

      {/* 独立零尺寸 Sheet 宿主，避免主内容切换状态时干扰 .sheet 退场生命周期 */}
      <VStack
        frame={{ width: 0, height: 0 }}
        sheet={{
          isPresented: showSheet,
          onChanged: (val: boolean) => {
            console.log(`[PermissionGate] sheet onChanged: ${val}`)
            if (!val) {
              resolveSheetDismissed()
              if (showSheetRef.current) {
                handleSkip()
              }
            }
          },
          content: (
            <PermissionGuideSheet
              key={`permission-guide-sheet-${sheetSeq}`}
              onAgree={handleAgree}
              onSkip={handleSkip}
            />
          ),
        }}
      />
    </ZStack>
  )
}
