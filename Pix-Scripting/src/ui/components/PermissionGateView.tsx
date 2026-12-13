import {
  ProgressView,
  Script,
  Text,
  VStack,
  ZStack,
  useEffect,
  useRef,
  useState,
  type VirtualNode,
} from "scripting"
import {
  markPermissionGuideCompleted,
  requestAllScriptPermissions,
} from "../../platform/permissions"
import { DreamyFluidBackground } from "./DreamyBackground"
import { PermissionGuideSheet } from "./PermissionGuideSheet"
import { getSessionBrandFont } from "./brandFont"
import { shadowText } from "./shadow"

type GatePhase = "guide" | "requesting" | "preparing" | "ready"

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * 首次进入脚本的权限引导承接层
 *
 * 在用户点击「同意并申请权限」之前不触发任何 FileManager / settings 读取，
 * 先呈现与启动页一致的梦幻流体光晕背景并拉起权限说明 Sheet；
 * 用户同意后先收起说明 Sheet，再一次性发起全部 5 项权限申请，随后完成存储初始化并切入主界面。
 */
export function PermissionGateView(props: {
  onPrepareApp: () => Promise<void>
  renderApp: () => VirtualNode
}) {
  const { onPrepareApp, renderApp } = props
  const [phase, setPhase] = useState<GatePhase>("guide")
  const [showSheet, setShowSheet] = useState(false)
  const showSheetRef = useRef(false)
  const handlingRef = useRef(false)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    console.log("[PermissionGate] mounted, scheduling guide sheet")
    const timer = setTimeout(() => {
      if (mountedRef.current && !handlingRef.current) {
        showSheetRef.current = true
        setShowSheet(true)
        console.log("[PermissionGate] guide sheet presented")
      }
    }, 220)
    return () => {
      mountedRef.current = false
      clearTimeout(timer)
    }
  }, [])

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

  const handleAgree = () => {
    if (handlingRef.current) return
    handlingRef.current = true
    showSheetRef.current = false
    setShowSheet(false)
    setPhase("requesting")
    console.log("[PermissionGate] user agreed, requesting all permissions")
    void (async () => {
      // 等待说明 Sheet 完全收起后再弹出 Scripting 原生权限面板，避免 iOS modal 冲突
      await delay(400)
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
      }
      await finishAndEnterApp()
    })()
  }

  const handleSkip = () => {
    if (handlingRef.current) return
    handlingRef.current = true
    showSheetRef.current = false
    setShowSheet(false)
    console.log("[PermissionGate] user declined guide, exiting script")
    void (async () => {
      await delay(200)
      Script.exit()
    })()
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
      sheet={{
        isPresented: showSheet,
        onChanged: (val: boolean) => {
          if (!val && showSheetRef.current) {
            handleSkip()
          }
        },
        content: (
          <PermissionGuideSheet
            onAgree={handleAgree}
            onSkip={handleSkip}
          />
        ),
      }}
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
        ) : null}
      </VStack>
    </ZStack>
  )
}
