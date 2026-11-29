import {
  Button,
  ColorPicker,
  Device,
  DisclosureGroup,
  Group,
  HStack,
  Image,
  List,
  Menu,
  NavigationLink,
  Picker,
  Rectangle,
  Script,
  Section,
  Slider,
  Spacer,
  Text,
  TextField,
  Toggle,
  Widget,
  type Color,
  useEffect,
  useMemo,
  useState,
  VStack,
  ZStack,
} from "scripting"
import { useLayoutMetrics, IPAD_WIDE_MIN_WIDTH } from "./Hooks"
import { useExperimentalAmbientPalette } from "./ambient"
import { AppNavigationLink, useDualRoute } from "./DualRouteContext"
import {
  PAGE_TOOLBAR_BACKGROUND,
  PAGE_TOOLBAR_BACKGROUND_VISIBILITY,
} from "./components/pageChrome"
import {
  cacheUsageBytes,
  clearCache,
  enforceCacheLimit,
} from "../image/imageLoader"
import { clearHistory, historyCount, onHistoryChanged } from "../store/history"
import { populateWidgetPool, refreshAllWidgets } from "../store/widgetStore"
import { FeatureHighlightsSheet } from "./components/FeatureHighlightsSheet"
import { IpadSplitViewNoticeSheet } from "./components/IpadSplitViewNoticeSheet"
import { DEFAULT_GLASS_TINT_COLOR, DEFAULT_GLASS_TINT_STRENGTH } from "./components/glass"
import {
  CACHE_LIMIT_VALUES,
  formatCustomRankingSummary,
  getPreferredColorScheme,
  loadSettings,
  onSettingsChanged,
  resetSettings,
  updateSettings,
  type BaseAmbientAlgorithm,
  type ExperimentalAmbientAlgorithm,
  type GeminiMotionSpeed,
  type LaunchPage,
  type PrivacyShieldMaterial,
  type QuickActionButtonAction,
  type QuickActionButtonPosition,
  type HapticFeedbackPreference,
  type TopBarEffect,
  type ColorSchemeMode,
  type NavigationTransitionStyle,
  type WidgetDefaultSource,
} from "../store/settings"
import { loadBlocklist, onBlocklistChanged } from "../store/blocklist"
import {
  DockActionBar,
  SETTINGS_DOCK_ITEMS,
  useRegisterBottomAccessory,
  type DockActionItem,
} from "./bottomAccessory"

import { triggerHaptic } from "../platform/haptics"
import { isScriptingPro } from "../platform/pro"
import {
  loadCustomAIProfile,
  onCustomAIConfigChanged,
  updateCustomAIProfile,
  getCustomAIProviderName,
  type CustomAIProfile,
} from "../store/customAI"
import { editAIShowSettings, syncWebCookies } from "../api/pixiv"
import { session } from "../api/session"
import { clearUgoiraCache, ugoiraCacheUsageBytes } from "../ugoira/ugoira"
import { useTimedFlag } from "./Hooks"

declare const Dialog: any

interface SectionExpandedState {
  content: boolean
  ranking: boolean
  appearance: boolean
  colorAmbient: boolean
  features: boolean
  ai: boolean
  widgets: boolean
  quality: boolean
  network: boolean
  download: boolean
  history: boolean
  cache: boolean
  debug: boolean
}

const DEFAULT_EXPANDED_STATE: SectionExpandedState = {
  content: false,
  ranking: false,
  appearance: false,
  colorAmbient: false,
  features: false,
  ai: false,
  widgets: false,
  quality: false,
  network: false,
  download: false,
  history: false,
  cache: false,
  debug: false,
}

// 「调试高级」里 AdvancedNumberRow 的条数（不含 Toggle）。
// 折叠摘要是手写的，增删滑块时必须同步这两个常量，否则又会对不上。
const DEBUG_PARAM_BASE_COUNT = 16
const DEBUG_GEMINI_PARAM_COUNT = 10

const WIDGET_OPTIONS = [
  ["ranking_day", "日榜"],
  ["ranking_week", "周榜"],
  ["ranking_month", "月榜"],
  ["follow", "关注"],
  ["recommend", "推荐"],
  ["pixivision", "特辑"],
].map(([t, l]) => <Text key={t} tag={t}>{l}</Text>)

const HIGH_RES_OPTIONS = [
  <Text key="large" tag="large">大图</Text>,
  <Text key="original" tag="original">原图</Text>,
]

export function SettingsView() {
  const [settings, setSettings] = useState(() => loadSettings())
  const [blocklist, setBlocklist] = useState(() => loadBlocklist())
  const [aiProfile, setAiProfile] = useState<CustomAIProfile>(() => loadCustomAIProfile())
  const [settingsReset, setSettingsReset] = useTimedFlag()
  const [activeSheet, setActiveSheet] = useState<"none" | "highlights" | "splitView">("none")
  const [cacheSize, setCacheSize] = useState<number | null>(null)
  const [cacheCleared, setCacheCleared] = useTimedFlag()
  const [historyTotal, setHistoryTotal] = useState<number>(() => historyCount())
  const [historyCleared, setHistoryCleared] = useTimedFlag()
  const [syncingWebCookie, setSyncingWebCookie] = useState(false)
  const [widgetRefreshed, setWidgetRefreshed] = useTimedFlag()
  const [, setWebCookieVersion] = useState(0)
  const [experimentalImmersionKey, setExperimentalImmersionKey] = useState(0)
  const [glassInteractiveKey, setGlassInteractiveKey] = useState(0)

  const [expanded, setExpanded] = useState<SectionExpandedState>(DEFAULT_EXPANDED_STATE)
  const { isSplitViewActive } = useDualRoute()
  const layoutMetrics = useLayoutMetrics()
  const isFullScreenPad =
    Device.isiPad &&
    !isSplitViewActive &&
    layoutMetrics.width >= IPAD_WIDE_MIN_WIDTH

  function setExpandedKey<K extends keyof SectionExpandedState>(key: K, value: boolean) {
    setExpanded((prev) => ({ ...prev, [key]: value }))
  }

  function expandAll() {
    setExpanded({
      content: true,
      ranking: true,
      appearance: true,
      colorAmbient: true,
      features: true,
      ai: true,
      widgets: true,
      quality: true,
      network: true,
      download: true,
      history: true,
      cache: true,
      debug: true,
    })
  }

  function collapseAll() {
    setExpanded({
      content: false,
      ranking: false,
      appearance: false,
      colorAmbient: false,
      features: false,
      ai: false,
      widgets: false,
      quality: false,
      network: false,
      download: false,
      history: false,
      cache: false,
      debug: false,
    })
  }

  function refreshCacheSize() {
    setCacheSize(cacheUsageBytes() + ugoiraCacheUsageBytes())
  }

  function refreshHistoryTotal() {
    setHistoryTotal(historyCount())
  }

  useEffect(() => {
    refreshHistoryTotal()
    // 缓存占用进页算一次（静态图与动图都走账本求和，不再递归扫目录），修改额度与清空缓存时再刷新。
    refreshCacheSize()
    const unsubscribeSettings = onSettingsChanged(() => {
      setSettings(loadSettings())
    })
    const unsubscribeBlocklist = onBlocklistChanged(() => {
      setBlocklist(loadBlocklist())
    })
    const unsubscribeHistory = onHistoryChanged(() => {
      refreshHistoryTotal()
    })
    const unsubscribeCustomAI = onCustomAIConfigChanged((updated) => {
      setAiProfile({ ...updated })
    })
    return () => {
      unsubscribeSettings()
      unsubscribeBlocklist()
      unsubscribeHistory()
      unsubscribeCustomAI()
    }
  }, [])

  function update(patch: Partial<typeof settings>) {
    setSettings(updateSettings(patch))
  }

  async function handleResetSettings() {
    try {
      triggerHaptic("warning")
    } catch {}
    let confirmed = false
    if (typeof Dialog !== "undefined" && typeof Dialog.confirm === "function") {
      confirmed = await Dialog.confirm({
        title: "重置应用设置",
        message: "确定要将所有应用设置恢复为默认配置吗？该操作不可撤销。",
        confirmLabel: "重置",
        cancelLabel: "取消",
      })
    } else {
      confirmed = true
    }
    if (confirmed) {
      try {
        triggerHaptic("warning")
      } catch {}
      const next = resetSettings()
      setSettings(next)
      setSettingsReset()
      setExperimentalImmersionKey((k) => k + 1)
      setActiveSheet("highlights")
    }
  }

  const handleCloseHighlights = () => {
    setActiveSheet("none")
    if (!settings.hasSeenFeatureHighlights) {
      update({ hasSeenFeatureHighlights: true })
    }

    // 若当前为 iPad 且尚未看过平行视界提示，等待前一个 Sheet 收起动画完成后优雅接力拉起
    const currentSettings = loadSettings()
    if (Device.isiPad && !currentSettings.hasSeenIpadSplitViewNotice) {
      setTimeout(() => {
        setActiveSheet("splitView")
      }, 450)
    }
  }

  const handleCloseSplitView = () => {
    setActiveSheet("none")
    if (!settings.hasSeenIpadSplitViewNotice) {
      update({ hasSeenIpadSplitViewNotice: true })
    }
  }

  const resetContextMenu = useMemo(() => {
    return {
      menuItems: (
        <Group>
          <Button
            title="重置为默认设置"
            systemImage="arrow.counterclockwise"
            role="destructive"
            action={handleResetSettings}
          />
        </Group>
      ),
    }
  }, [])

  const isAppleMusic = settings.pageLayout === "appleMusic"

  const settingsDockAccessory = useMemo(() => {
    // 条目与宿主兜底件同源（SETTINGS_DOCK_ITEMS），这里只补长按重置菜单
    const items: DockActionItem[] = SETTINGS_DOCK_ITEMS.map((item) =>
      item.key === "reset" ? { ...item, contextMenu: resetContextMenu } : item
    )
    return <DockActionBar items={items} />
  }, [resetContextMenu])

  useRegisterBottomAccessory(
    "settings",
    settingsDockAccessory,
    isAppleMusic
  )

  function clearAllCaches() {
    clearCache()
    clearUgoiraCache()
    setCacheCleared()
    setCacheSize(0)
  }

  function clearAllHistory() {
    clearHistory()
    setHistoryCleared()
    setHistoryTotal(0)
  }

  function formatSize(bytes: number): string {
    if (bytes >= 1024 * 1024 * 1024) {
      return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`
    }
    if (bytes >= 1024 * 1024) {
      return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    }
    return `${(bytes / 1024).toFixed(0)} KB`
  }

  const activeKeys: (keyof SectionExpandedState)[] = [
    "content",
    "features",
    "appearance",
    "colorAmbient",
    "ranking",
    "ai",
    "widgets",
    "quality",
    "download",
    "history",
    "cache",
    ...(settings.advancedSettingsUnlocked ? (["debug"] as (keyof SectionExpandedState)[]) : []),
  ]
  const isAllExpanded = activeKeys.every((key) => expanded[key])

  function toggleExpandAll() {
    triggerHaptic("selection")
    if (isAllExpanded) {
      collapseAll()
    } else {
      expandAll()
    }
  }

  const user = session.user
  const avatarURL = user?.profile_image_urls?.px_170x170 ?? null
  const { ambientBackground } = useExperimentalAmbientPalette(avatarURL, true)
  const customTint =
    settings.glassCustomTintEnabled && settings.glassTintColor
      ? (settings.glassTintColor as Color)
      : undefined
  const preferredColorScheme = getPreferredColorScheme(settings)

  return (
    <ZStack
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      preferredColorScheme={preferredColorScheme}
      environments={{ colorScheme: preferredColorScheme }}
      navigationTitle={isFullScreenPad ? "" : "应用设置"}
      navigationBarTitleDisplayMode="inline"
      toolbarBackground={PAGE_TOOLBAR_BACKGROUND}
      toolbarBackgroundVisibility={PAGE_TOOLBAR_BACKGROUND_VISIBILITY}
      toolbar={{
        principal: isFullScreenPad ? undefined : (
          <Text font="title2" fontWeight="bold">
            应用设置
          </Text>
        ),
        topBarTrailing: isFullScreenPad
          ? [
              <Menu
                key="settings-wide-menu"
                label={
                  <HStack alignment="center" spacing={4}>
                    <Text font="subheadline" fontWeight="semibold">
                      应用设置
                    </Text>
                    <Image
                      systemName="chevron.down"
                      font="caption2"
                      foregroundStyle="secondaryLabel"
                    />
                  </HStack>
                }
              >
                <Button
                  title={isAllExpanded ? "折叠全部区块" : "展开全部区块"}
                  systemImage={isAllExpanded ? "rectangle.compress.vertical" : "rectangle.expand.vertical"}
                  action={toggleExpandAll}
                />
                <Button
                  title="版本更新亮点"
                  systemImage="lightbulb"
                  action={() => {
                    triggerHaptic("light")
                    setActiveSheet("highlights")
                  }}
                />
                <Button
                  title="重置为默认设置"
                  systemImage="arrow.counterclockwise"
                  role="destructive"
                  action={handleResetSettings}
                />
              </Menu>,
            ]
          : isSplitViewActive
            ? [
                <Button
                  key="settings-split-expand-btn"
                  action={toggleExpandAll}
                >
                  <Image
                    systemName={isAllExpanded ? "rectangle.compress.vertical" : "rectangle.expand.vertical"}
                  />
                </Button>,
                <Button
                  key="settings-split-highlights-btn"
                  action={() => {
                    triggerHaptic("light")
                    setActiveSheet("highlights")
                  }}
                >
                  <Image systemName="lightbulb" />
                </Button>,
                <Button
                  key="settings-split-reset-btn"
                  action={() => {}}
                  contextMenu={{
                    menuItems: (
                      <Group>
                        <Button
                          title="重置为默认设置"
                          systemImage="arrow.counterclockwise"
                          role="destructive"
                          action={handleResetSettings}
                        />
                      </Group>
                    ),
                  }}
                >
                  <Image
                    systemName={settingsReset ? "checkmark" : "arrow.counterclockwise"}
                    foregroundStyle={settingsReset ? "systemGreen" : undefined}
                  />
                </Button>,
              ]
            : [
                // iPhone 样式与台前调度窄窗口：收拢为单一更多菜单，使得左侧返回与右侧菜单宽度对称，中间标题「应用设置」完全居中
                <Menu key="settings-narrow-more-menu" label={<Image systemName="ellipsis.circle" />}>
                  <Button
                    title={isAllExpanded ? "折叠全部区块" : "展开全部区块"}
                    systemImage={isAllExpanded ? "rectangle.compress.vertical" : "rectangle.expand.vertical"}
                    action={toggleExpandAll}
                  />
                  <Button
                    title="版本更新亮点"
                    systemImage="lightbulb"
                    action={() => {
                      triggerHaptic("light")
                      setActiveSheet("highlights")
                    }}
                  />
                  <Button
                    title="重置为默认设置"
                    systemImage="arrow.counterclockwise"
                    role="destructive"
                    action={handleResetSettings}
                  />
                </Menu>,
              ],
      }}
    >
      {typeof ambientBackground === "object" && ambientBackground !== null ? (
        ambientBackground
      ) : (
        <Rectangle fill={ambientBackground ?? "clear"} ignoresSafeArea={true} />
      )}
      <List
        scrollContentBackground={ambientBackground ? "hidden" : undefined}
        listSectionSpacing={6}
        contentMargins={{
          edges: ["top", "horizontal"],
          insets: { top: 0, leading: 8, bottom: 0, trailing: 8 },
          placement: "scrollContent",
        }}
        sheet={{
          isPresented: activeSheet !== "none",
          onChanged: (val: boolean) => {
            if (!val) {
              if (activeSheet === "highlights") {
                handleCloseHighlights()
              } else if (activeSheet === "splitView") {
                handleCloseSplitView()
              } else {
                setActiveSheet("none")
              }
            }
          },
          content:
            activeSheet === "highlights" ? (
              <FeatureHighlightsSheet onClose={handleCloseHighlights} />
            ) : activeSheet === "splitView" ? (
              <IpadSplitViewNoticeSheet onClose={handleCloseSplitView} />
            ) : (
              <VStack />
            ),
        }}
      >
      {/* 1. 内容显示 */}
      <Section
        header={
          <HStack spacing={4} alignment="center">
            <Image systemName="info.circle" font="caption" foregroundStyle="secondaryLabel" />
            <Text font="caption" foregroundStyle="secondaryLabel">
              部分设置仅在 Scripting TestFlight 版本中生效
            </Text>
          </HStack>
        }
      >
        <DisclosureGroup
          isExpanded={expanded.content}
          onChanged={(v) => setExpandedKey("content", v)}
          label={
            <HStack spacing={10} alignment="center">
              <Image systemName="eye.fill" font="body" foregroundStyle="systemBlue" frame={{ width: 24, alignment: "center" }} />
              <Text font="headline">内容显示</Text>
              <Spacer />
              {!expanded.content ? (
                <Text font="footnote" foregroundStyle="tertiaryLabel">
                  {[
                    `R18:${settings.showR18 ? "开" : "关"}`,
                    `R18G:${settings.showR18G ? "开" : "关"}`,
                    `AI:${settings.showAI ? "开" : "关"}`,
                    `小说:${settings.hideNovels ? "关" : "开"}`,
                  ].join("·")}
                </Text>
              ) : null}
            </HStack>
          }
        >
          <Toggle
            title="显示 R18 作品"
            value={settings.showR18}
            onChanged={(value) => update({ showR18: value })}
          />
          <Toggle
            title="显示 R18G 作品"
            value={settings.showR18G}
            onChanged={(value) => update({ showR18G: value })}
          />
          <Toggle
            title="显示 AI 生成作品"
            value={settings.showAI}
            onChanged={async (value) => {
              update({ showAI: value })
              try {
                const token = await session.getValidToken()
                if (token) {
                  await editAIShowSettings(value, token)
                }
              } catch (e: any) {
                console.log("editAIShowSettings error:", e?.message ?? e)
              }
            }}
          />
          <Toggle
            value={settings.exemptFilterForPersonal}
            onChanged={(value) => update({ exemptFilterForPersonal: value })}
          >
            <VStack alignment="leading" spacing={2}>
              <Text font="body">豁免关注/追更/收藏/记录</Text>
              <Text font="caption" foregroundStyle="secondaryLabel">
                开启后R18/R18G/AI作品过滤对这些项目不再生效
              </Text>
            </VStack>
          </Toggle>
          <Toggle
            title="我不看小说！"
            value={settings.hideNovels}
            onChanged={(value) => update({ hideNovels: value })}
          />
          <AppNavigationLink value="blockedSettings">
            <HStack spacing={8}>
              <Text font="body">屏蔽设置</Text>
              <Spacer />
              <Text font="caption" foregroundStyle={customTint ?? "secondaryLabel"}>
                标签 {blocklist.blockedTags.length}·用户 {blocklist.blockedUsers.length}
              </Text>
            </HStack>
          </AppNavigationLink>
        </DisclosureGroup>
      </Section>

      {/* 2. 功能交互 */}
      <Section>
        <DisclosureGroup
          isExpanded={expanded.features}
          onChanged={(v) => setExpandedKey("features", v)}
          label={
            <HStack spacing={10} alignment="center">
              <Image systemName="slider.horizontal.3" font="body" foregroundStyle="systemIndigo" frame={{ width: 24, alignment: "center" }} />
              <Text font="headline">功能交互</Text>
              <Spacer />
              {!expanded.features ? (
                <Text font="footnote" foregroundStyle="tertiaryLabel">
                  展开
                </Text>
              ) : null}
            </HStack>
          }
        >
          <Group>
            <Toggle
              value={settings.privacyShieldEnabled}
              onChanged={(value) => update({ privacyShieldEnabled: value })}
            >
              <VStack alignment="leading" spacing={2}>
                <Text font="body">多任务隐私保护</Text>
                <Text font="caption" foregroundStyle="secondaryLabel">
                  切换多任务或退入后台时模糊遮挡界面
                </Text>
              </VStack>
            </Toggle>
            {settings.privacyShieldEnabled ? (
              <Picker
                title="遮罩模糊强度"
                value={settings.privacyShieldMaterial}
                onChanged={(value: string) =>
                  update({ privacyShieldMaterial: value as PrivacyShieldMaterial })
                }
              >
                <Text tag="ultraThinMaterial">超薄</Text>
                <Text tag="thinMaterial">较薄</Text>
                <Text tag="regularMaterial">标准</Text>
              </Picker>
            ) : null}
          </Group>
          <Toggle
            title="预取后续图片"
            value={settings.prefetchEnabled}
            onChanged={(value) => update({ prefetchEnabled: value })}
          />
          <Toggle
            value={settings.quickActionButtonEnabled}
            onChanged={(value) => update({ quickActionButtonEnabled: value })}
          >
            <VStack alignment="leading" spacing={2}>
              <Text font="body">快捷操作按钮</Text>
              <Text font="caption" foregroundStyle="secondaryLabel">
                苹果音乐样式下由该样式统一控制
              </Text>
            </VStack>
          </Toggle>
          {settings.quickActionButtonEnabled ? (
            <Group>
              <Picker
                title="快捷操作按钮定义"
                value={settings.quickActionButtonAction}
                onChanged={(value: string) =>
                  update({ quickActionButtonAction: value as QuickActionButtonAction })
                }
              >
                <Text tag="bookmark">收藏</Text>
                <Text tag="follow">关注</Text>
                <Text tag="download">下载</Text>
              </Picker>
              <Picker
                title="快捷操作按钮位置"
                value={settings.quickActionButtonPosition}
                onChanged={(value: string) =>
                  update({ quickActionButtonPosition: value as QuickActionButtonPosition })
                }
              >
                <Text tag="leading">左下角</Text>
                <Text tag="trailing">右下角</Text>
              </Picker>
            </Group>
          ) : null}
          <Picker
            title="启动页面"
            value={settings.launchPage}
            onChanged={(value: string) =>
              update({ launchPage: value as LaunchPage })
            }
          >
            <Text tag="discovery">探索</Text>
            <Text tag="ranking">排行</Text>
            <Text tag="following">关注</Text>
          </Picker>
          <Picker title="追更顺序" value={settings.watchlistSortOrder} onChanged={(value: string) => update({ watchlistSortOrder: value as "asc" | "desc" })}>
            <Text tag="asc">从第一话开始</Text>
            <Text tag="desc">从最新话开始</Text>
          </Picker>
          <Picker title="长按收藏按钮" value={settings.longPressBookmarkAction} onChanged={(value: string) => update({ longPressBookmarkAction: value as "off" | "follow" | "detail" })}>
            <Text tag="off">关闭长按功能</Text>
            <Text tag="follow">一键关注作者</Text>
            <Text tag="detail">打开收藏窗口</Text>
          </Picker>
          <Picker title="关闭按钮行为" value={settings.closeButtonAction} onChanged={(value: string) => update({ closeButtonAction: value as "minimize" | "exit" })}>
            <Text tag="minimize">后台运行</Text>
            <Text tag="exit">完全关闭</Text>
          </Picker>
          <Picker
            label={
              <VStack alignment="leading" spacing={2}>
                <Text>触觉反馈</Text>
                {settings.hapticFeedbackPreference === "compact" ? (
                  <Text font="caption2" foregroundStyle="secondaryLabel">
                    关键操作反馈
                  </Text>
                ) : settings.hapticFeedbackPreference === "full" ? (
                  <Text font="caption2" foregroundStyle="secondaryLabel">
                    {isScriptingPro() ? "全量细腻触感" : "全量系统触感"}
                  </Text>
                ) : null}
              </VStack>
            }
            value={settings.hapticFeedbackPreference}
            onChanged={(value: string) => {
              const next = value as HapticFeedbackPreference
              update({ hapticFeedbackPreference: next })
              if (next !== "off") {
                triggerHaptic("selection")
              }
            }}
          >
            <Text tag="full">饱满</Text>
            <Text tag="compact">克制</Text>
            <Text tag="off">关闭</Text>
          </Picker>
          <Toggle
            title="关注后推荐相似创作者"
            value={settings.showRelatedUsersOnFollow}
            onChanged={(value) => update({ showRelatedUsersOnFollow: value })}
          />
          <Toggle
            title="灵动岛实时进度"
            value={settings.enableLiveActivity}
            onChanged={(value) => update({ enableLiveActivity: value })}
          />
          <Toggle
            title="任务完成后通知"
            value={settings.enableTaskNotification}
            onChanged={(value) => update({ enableTaskNotification: value })}
          />
          <HStack spacing={8} alignment="center">
            <VStack alignment="leading" spacing={2}>
              <Text font="body">Web 登录态</Text>
              <Text font="caption" foregroundStyle="secondaryLabel">
                部分功能需要Web接口
              </Text>
            </VStack>
            <Spacer />
            <Button
              buttonStyle="glass"
              controlSize="small"
              disabled={syncingWebCookie}
              action={async () => {
                setSyncingWebCookie(true)
                triggerHaptic("light")
                try {
                  const ok = await syncWebCookies()
                  if (ok) {
                    triggerHaptic("success")
                  }
                  setWebCookieVersion((v) => v + 1)
                } catch (e: any) {
                  console.log("syncWebCookies error:", e?.message ?? e)
                } finally {
                  setSyncingWebCookie(false)
                }
              }}
            >
              {session.webCookie ? (
                <HStack spacing={4} alignment="center">
                  <Text font="body">{syncingWebCookie ? "同步中…" : "已同步"}</Text>
                  {!syncingWebCookie ? (
                    <Image
                      systemName="checkmark"
                      font="subheadline"
                      fontWeight="bold"
                      foregroundStyle="systemGreen"
                    />
                  ) : null}
                </HStack>
              ) : (
                <Text font="body">
                  {syncingWebCookie ? "同步中…" : "立即同步"}
                </Text>
              )}
            </Button>
          </HStack>
        </DisclosureGroup>
      </Section>

      {/* 3. 外观布局 */}
      <Section>
        <DisclosureGroup
          isExpanded={expanded.appearance}
          onChanged={(v) => setExpandedKey("appearance", v)}
          label={
            <HStack spacing={10} alignment="center">
              <Image systemName="paintpalette" font="body" foregroundStyle="systemPink" frame={{ width: 24, alignment: "center" }} />
              <Text font="headline">外观布局</Text>
              <Spacer />
              {!expanded.appearance ? (
                <Text font="footnote" foregroundStyle="tertiaryLabel">
                  {[
                    settings.pageLayout === "appleMusic" ? "苹果音乐" : "经典样式",
                    settings.navigationTransition === "zoom" ? "缩放展开" : "经典推入",
                    Device.isiPad
                      ? settings.splitViewEnabledLandscape && settings.splitViewEnabledPortrait
                        ? "平行视界"
                        : settings.splitViewEnabledLandscape
                          ? "横屏分栏"
                          : settings.splitViewEnabledPortrait
                            ? "竖屏分栏"
                            : "单栏"
                      : settings.heroFirstFeedCard ? "全宽" : "双列",
                    settings.compactIllustCard ? "简约" : null,
                  ]
                    .filter(Boolean)
                    .join("·")}
                </Text>
              ) : null}
            </HStack>
          }
        >
          <Picker
            title="页面布局"
            value={settings.pageLayout}
            onChanged={(value: string) =>
              update({ pageLayout: value as "classic" | "appleMusic" })
            }
          >
            <Text tag="appleMusic">苹果音乐</Text>
            <Text tag="classic">经典样式</Text>
          </Picker>
          <Picker
            label={
              <VStack alignment="leading" spacing={2}>
                <Text>页面转场</Text>
                {settings.navigationTransition === "zoom" ? (
                  <Text font="caption2" foregroundStyle="secondaryLabel">
                    「缩放展开」为实验性功能
                  </Text>
                ) : null}
              </VStack>
            }
            value={settings.navigationTransition}
            onChanged={(value: string) => {
              triggerHaptic("selection")
              update({ navigationTransition: value as NavigationTransitionStyle })
            }}
          >
            <Text tag="push">经典推入</Text>
            <Text tag="zoom">缩放展开</Text>
          </Picker>
          <Picker
            label={
              <VStack alignment="leading" spacing={2}>
                <Text>顶栏过渡</Text>
                <Text font="caption2" foregroundStyle="secondaryLabel">
                  {`兼容 ${Device.isiPad ? "iPadOS" : "iOS"} 27 改动引入，以实际观感为准`}
                </Text>
              </VStack>
            }
            value={settings.topBarEffect}
            onChanged={(value: string) =>
              update({ topBarEffect: value as TopBarEffect })
            }
          >
            <Text tag="system">系统</Text>
            <Text tag="clear">透明</Text>
            <Text tag="soft">柔和</Text>
            <Text tag="tinted">色调</Text>
          </Picker>
          <Toggle
            value={settings.heroFirstFeedCard}
            onChanged={(value) => update({ heroFirstFeedCard: value })}
          >
            <VStack alignment="leading" spacing={2}>
              <Text>瀑布流首图全宽展示</Text>
              <Text font="caption2" foregroundStyle="secondaryLabel">
                {Device.isiPad
                  ? "探索与排行页面的首张作品占满整行展示；仅在平行视界、分屏应用与台前调度窄窗下生效"
                  : "探索与排行页面的首张作品占满整行展示"}
              </Text>
            </VStack>
          </Toggle>
          <Toggle
            value={settings.compactIllustCard}
            onChanged={(value) => update({ compactIllustCard: value })}
          >
            <Text>简约图片卡片</Text>
          </Toggle>
          <Toggle
            value={settings.minimizeTabBarOnScroll}
            onChanged={(value) => update({ minimizeTabBarOnScroll: value })}
          >
            <VStack alignment="leading" spacing={2}>
              <Text>滚动时收起底栏</Text>
              <Text font="caption2" foregroundStyle="secondaryLabel">
                向下滚动页面内容时自动收缩底部标签栏
              </Text>
            </VStack>
          </Toggle>
          {Device.isiPad ? (
            <>
              <Toggle
                value={settings.splitViewEnabledLandscape}
                onChanged={(value) => update({ splitViewEnabledLandscape: value })}
              >
                <Text>横屏平行视界</Text>
              </Toggle>
              {settings.splitViewEnabledLandscape ? (
                <VStack alignment="leading" spacing={6} padding={{ vertical: 4 }}>
                  <HStack>
                    <Text>横屏左栏宽度比例</Text>
                    <Spacer />
                    <Text foregroundStyle="secondaryLabel">{`${settings.splitRatioLandscape}%`}</Text>
                  </HStack>
                  <Slider
                    min={25}
                    max={60}
                    step={1}
                    value={settings.splitRatioLandscape}
                    onChanged={(value) => update({ splitRatioLandscape: Math.round(value) })}
                  />
                </VStack>
              ) : null}
              <Toggle
                value={settings.splitViewEnabledPortrait}
                onChanged={(value) => update({ splitViewEnabledPortrait: value })}
              >
                <Text>竖屏平行视界</Text>
              </Toggle>
              {settings.splitViewEnabledPortrait ? (
                <VStack alignment="leading" spacing={6} padding={{ vertical: 4 }}>
                  <HStack>
                    <Text>竖屏左栏宽度比例</Text>
                    <Spacer />
                    <Text foregroundStyle="secondaryLabel">{`${settings.splitRatioPortrait}%`}</Text>
                  </HStack>
                  <Slider
                    min={25}
                    max={60}
                    step={1}
                    value={settings.splitRatioPortrait}
                    onChanged={(value) => update({ splitRatioPortrait: Math.round(value) })}
                  />
                </VStack>
              ) : null}
              <Button
                action={() => {
                  triggerHaptic("light")
                  setActiveSheet("splitView")
                }}
              >
                <HStack spacing={8} alignment="center">
                  <Image systemName="rectangle.split.2x1" font="subheadline" foregroundStyle={customTint ?? "systemBlue"} />
                  <Text font="subheadline">查看平行视界介绍</Text>
                  <Spacer />
                  <Image systemName="chevron.right" font="caption2" foregroundStyle="tertiaryLabel" />
                </HStack>
              </Button>
            </>
          ) : null}
        </DisclosureGroup>
      </Section>

      {/* 4. 色彩光感 */}
      <Section>
        <DisclosureGroup
          isExpanded={expanded.colorAmbient}
          onChanged={(v) => setExpandedKey("colorAmbient", v)}
          label={
            <HStack spacing={10} alignment="center">
              <Image systemName="sun.max.fill" font="body" foregroundStyle="systemIndigo" frame={{ width: 24, alignment: "center" }} />
              <Text font="headline">色彩光感</Text>
              <Spacer />
              {!expanded.colorAmbient ? (
                <Text font="footnote" foregroundStyle="tertiaryLabel">
                  {[
                    settings.glassCustomTintEnabled ? "色调:开" : null,
                    settings.ambientImmersion
                      ? `光感:${
                          settings.experimentalImmersion
                            ? settings.experimentalImmersionAlgorithm === "transcend"
                              ? "超越"
                              : settings.experimentalImmersionAlgorithm === "geminiA"
                                ? "Gemini A"
                                : "Gemini B"
                            : settings.ambientAlgorithm === "classic"
                              ? "经典"
                              : settings.ambientAlgorithm === "explore"
                                ? "探索"
                                : "极致"
                        }·${
                          settings.ambientIntensity === "low"
                            ? "低"
                            : settings.ambientIntensity === "high"
                              ? "高"
                              : "中"
                        }${settings.novelReaderImmersion ? "·小说" : ""}`
                      : "光感:未开启",
                  ]
                    .filter(Boolean)
                    .join("·")}
                </Text>
              ) : null}
            </HStack>
          }
        >
          <Picker
            title="颜色模式"
            value={settings.colorScheme}
            onChanged={(value: string) => {
              triggerHaptic("selection")
              update({ colorScheme: value as ColorSchemeMode })
            }}
          >
            <Text tag="system">系统</Text>
            <Text tag="light">浅色</Text>
            <Text tag="dark">深色</Text>
          </Picker>
          <Toggle
            value={settings.glassCustomTintEnabled}
            onChanged={(value) => update({ glassCustomTintEnabled: value })}
          >
            <VStack alignment="leading" spacing={2}>
              <Text>自定义玻璃色调</Text>
              <Text font="caption2" foregroundStyle="secondaryLabel">
                为玻璃、底栏、按钮与菜单注入自定义主题色
              </Text>
            </VStack>
          </Toggle>
          {settings.glassCustomTintEnabled ? (
            <>
              <ColorPicker
                supportsOpacity={false}
                title="色调颜色"
                value={settings.glassTintColor as Color}
                onChanged={(color) => update({ glassTintColor: color })}
              />
              <VStack alignment="leading" spacing={6} padding={{ vertical: 4 }}>
                <HStack>
                  <Text>着色浓度</Text>
                  <Spacer />
                  <Text foregroundStyle={customTint ?? "secondaryLabel"}>{`${settings.glassTintStrength}%`}</Text>
                </HStack>
                <Slider
                  min={0}
                  max={100}
                  step={1}
                  value={settings.glassTintStrength}
                  onChanged={(value) => update({ glassTintStrength: Math.round(value) })}
                />
              </VStack>
              <HStack
                alignment="center"
                frame={{ maxWidth: "infinity" }}
                listRowSeparator={{ visibility: "hidden", edges: "top" }}
              >
                <Text>重置为默认色调</Text>
                <Spacer />
                <Button
                  buttonStyle="glass"
                  controlSize="small"
                  disabled={
                    settings.glassTintColor === DEFAULT_GLASS_TINT_COLOR &&
                    settings.glassTintStrength === DEFAULT_GLASS_TINT_STRENGTH
                  }
                  action={() => {
                    triggerHaptic("light")
                    update({
                      glassTintColor: DEFAULT_GLASS_TINT_COLOR,
                      glassTintStrength: DEFAULT_GLASS_TINT_STRENGTH,
                    })
                  }}
                >
                  <HStack spacing={4} alignment="center">
                    <Text font="body">重置</Text>
                    <Image systemName="arrow.counterclockwise" font="subheadline" fontWeight="semibold" />
                  </HStack>
                </Button>
              </HStack>
            </>
          ) : null}
          <Toggle
            key={`glass-interactive-${glassInteractiveKey}`}
            value={settings.glassInteractive}
            onChanged={async (value) => {
              if (value) {
                let confirmed = false
                try {
                  confirmed = await Dialog.confirm({
                    title: "提示",
                    message: "玻璃支持高亮与弹性形变，可能会增加渲染开销与电量消耗",
                    confirmLabel: "确认开启",
                    cancelLabel: "取消",
                  })
                } catch {
                  confirmed = false
                }
                if (confirmed) {
                  update({ glassInteractive: true })
                } else {
                  setGlassInteractiveKey((k) => k + 1)
                  update({ glassInteractive: false })
                }
              } else {
                update({ glassInteractive: false })
              }
            }}
          >
            <VStack alignment="leading" spacing={2}>
              <Text>玻璃交互</Text>
              <Text font="caption2" foregroundStyle="secondaryLabel">
                仅对新打开的页面生效
              </Text>
            </VStack>
          </Toggle>
          <Toggle
            title="沉浸光感"
            value={settings.ambientImmersion}
            onChanged={(value) => {
              if (!value) {
                update({
                  ambientImmersion: false,
                  experimentalImmersion: false,
                })
              } else {
                update({ ambientImmersion: true })
              }
            }}
          />
          {settings.ambientImmersion ? (
            <>
              <Picker
                title="沉浸光感强度"
                value={settings.ambientIntensity}
                onChanged={(value: string) =>
                  update({ ambientIntensity: value as "low" | "medium" | "high" })
                }
              >
                <Text tag="low">低</Text>
                <Text tag="medium">中</Text>
                <Text tag="high">高</Text>
              </Picker>
              <Picker
                label={
                  <VStack alignment="leading" spacing={2}>
                    <Text>沉浸光感算法</Text>
                    {settings.experimentalImmersion ? (
                      <Text font="caption2" foregroundStyle="secondaryLabel">
                        当前由实验性沉浸光感算法接管
                      </Text>
                    ) : null}
                  </VStack>
                }
                value={settings.ambientAlgorithm}
                onChanged={(value: string) =>
                  update({
                    ambientAlgorithm: value as BaseAmbientAlgorithm,
                  })
                }
              >
                <Text tag="classic">经典</Text>
                <Text tag="explore">探索</Text>
                <Text tag="ultimate">极致</Text>
              </Picker>
              <Toggle
                title="对小说正文页启用"
                value={settings.novelReaderImmersion}
                onChanged={(value) => update({ novelReaderImmersion: value })}
              />
              <Toggle
                key={`experimental-immersion-${experimentalImmersionKey}`}
                title="实验性沉浸光感"
                value={settings.experimentalImmersion}
                onChanged={async (value) => {
                  if (value) {
                    let confirmed = false
                    try {
                      confirmed = await Dialog.confirm({
                        title: "提示",
                        message: "实验性算法采用动态流体或多重物理光斑渲染，可能会增加设备发热和电量消耗",
                        confirmLabel: "确认开启",
                        cancelLabel: "取消",
                      })
                    } catch {
                      confirmed = false
                    }
                    if (confirmed) {
                      update({ experimentalImmersion: true })
                    } else {
                      setExperimentalImmersionKey((k) => k + 1)
                      update({
                        experimentalImmersion: false,
                      })
                    }
                  } else {
                    update({
                      experimentalImmersion: false,
                    })
                  }
                }}
              />
              {settings.experimentalImmersion ? (
                <>
                  <Picker
                    title="实验性沉浸光感算法"
                    value={settings.experimentalImmersionAlgorithm}
                    onChanged={(value: string) =>
                      update({
                        experimentalImmersionAlgorithm: value as ExperimentalAmbientAlgorithm,
                      })
                    }
                  >
                    <Text tag="transcend">超越</Text>
                    <Text tag="geminiA">Gemini A</Text>
                    <Text tag="geminiB">Gemini B</Text>
                  </Picker>
                  {settings.experimentalImmersionAlgorithm === "geminiA" ||
                  settings.experimentalImmersionAlgorithm === "geminiB" ? (
                    <Picker
                      title="Gemini 动效流速"
                      value={settings.geminiCustomParamsEnabled ? "custom" : settings.geminiMotionSpeed}
                      onChanged={(value: string) => {
                        if (value === "custom") {
                          update({ geminiCustomParamsEnabled: true })
                        } else {
                          update({
                            geminiCustomParamsEnabled: false,
                            geminiMotionSpeed: value as GeminiMotionSpeed,
                          })
                        }
                      }}
                    >
                      <Text tag="fast">轻快活跃</Text>
                      <Text tag="official">官方深沉</Text>
                      <Text tag="calm">静谧从容</Text>
                      {settings.geminiCustomParamsEnabled ? (
                        <Text tag="custom">自定义</Text>
                      ) : null}
                    </Picker>
                  ) : null}
                </>
              ) : null}
            </>
          ) : null}
        </DisclosureGroup>
      </Section>

      {/* 5. 排行榜单 */}
      <Section>
        <DisclosureGroup
          isExpanded={expanded.ranking}
          onChanged={(v) => setExpandedKey("ranking", v)}
          label={
            <HStack spacing={10} alignment="center">
              <Image systemName="chart.bar.xaxis" font="body" foregroundStyle="systemOrange" frame={{ width: 24, alignment: "center" }} />
              <Text font="headline">排行榜单</Text>
              <Spacer />
              {!expanded.ranking ? (
                <Text font="footnote" foregroundStyle="tertiaryLabel">
                  {settings.customRankingEnabled ? "自定义榜单" : "默认榜单"}
                </Text>
              ) : null}
            </HStack>
          }
        >
          <Toggle
            title="自定义榜单"
            value={settings.customRankingEnabled}
            onChanged={(value) => update({ customRankingEnabled: value })}
          />
          {settings.customRankingEnabled ? (
            <>
              <AppNavigationLink value="rankingCustomPicker:illust">
                <HStack spacing={8}>
                  <Text font="body">插画</Text>
                  <Spacer />
                  <Text font="caption" foregroundStyle={customTint ?? "secondaryLabel"}>
                    {formatCustomRankingSummary("illust", settings)}
                  </Text>
                </HStack>
              </AppNavigationLink>
              <AppNavigationLink value="rankingCustomPicker:manga">
                <HStack spacing={8}>
                  <Text font="body">漫画</Text>
                  <Spacer />
                  <Text font="caption" foregroundStyle={customTint ?? "secondaryLabel"}>
                    {formatCustomRankingSummary("manga", settings)}
                  </Text>
                </HStack>
              </AppNavigationLink>
              {!settings.hideNovels ? (
                <AppNavigationLink value="rankingCustomPicker:novel">
                  <HStack spacing={8}>
                    <Text font="body">小说</Text>
                    <Spacer />
                    <Text font="caption" foregroundStyle={customTint ?? "secondaryLabel"}>
                      {formatCustomRankingSummary("novel", settings)}
                    </Text>
                  </HStack>
                </AppNavigationLink>
              ) : null}
            </>
          ) : null}
        </DisclosureGroup>
      </Section>

      {/* 5. 智能助手 */}
      <Section
        footer={
          expanded.ai ? (
            <Text>
              {aiProfile.enabled
                ? "已启用自定义 AI 服务（优先级高于 Scripting 原生助手）。配置与密钥已通过钥匙串加密安全存储，支持 iCloud 跨设备同步。"
                : isScriptingPro()
                ? "当前已激活 Scripting PRO 会员（默认使用原生 Assistant 助手）。开启自定义服务后可接入各大主流 AI 模型。"
                : "当前未开通 Scripting PRO 会员。开启自定义 AI 服务并填入您的 API 密钥（支持 DeepSeek、OpenAI、Google、Anthropic 等主流厂商），即可免费使用完整AI助手功能"}
            </Text>
          ) : undefined
        }
      >
        <DisclosureGroup
          isExpanded={expanded.ai}
          onChanged={(v) => setExpandedKey("ai", v)}
          label={
            <HStack spacing={10} alignment="center">
              <Image systemName="sparkles" font="body" foregroundStyle="systemPurple" frame={{ width: 24, alignment: "center" }} />
              <Text font="headline">智能助手</Text>
              <Spacer />
              {!expanded.ai ? (
                <Text font="footnote" foregroundStyle="tertiaryLabel">
                  {aiProfile.enabled
                    ? getCustomAIProviderName(aiProfile)
                    : isScriptingPro()
                    ? "PRO 原生"
                    : "未开启"}
                </Text>
              ) : null}
            </HStack>
          }
        >
          <HStack spacing={8} alignment="center">
            <Text font="body">智能助手状态</Text>
            <Spacer />
            {aiProfile.enabled ? (
              <HStack spacing={4} alignment="center">
                <Image systemName="bolt.fill" font="caption" foregroundStyle="systemGreen" />
                <Text font="caption" foregroundStyle="systemGreen">
                  {getCustomAIProviderName(aiProfile)}
                </Text>
              </HStack>
            ) : isScriptingPro() ? (
              <HStack spacing={4} alignment="center">
                <Image systemName="crown.fill" font="caption" foregroundStyle="systemYellow" />
                <Text font="caption" foregroundStyle="systemBlue">
                  Scripting PRO (原生助手)
                </Text>
              </HStack>
            ) : (
              <HStack spacing={4} alignment="center">
                <Image systemName="info.circle" font="caption" foregroundStyle="systemOrange" />
                <Text font="caption" foregroundStyle="systemOrange">
                  未开启 (建议配置自定义 AI)
                </Text>
              </HStack>
            )}
          </HStack>

          <Toggle
            title="启用自定义 AI 模型"
            value={aiProfile.enabled}
            onChanged={(value) => {
              const next = updateCustomAIProfile({ enabled: value })
              setAiProfile(next)
            }}
          />

          {aiProfile.enabled ? (
            <AppNavigationLink value="customAISettings">
              <HStack spacing={8}>
                <Text font="body">模型配置与端点管理</Text>
                <Spacer />
                <Text font="caption" foregroundStyle={customTint ?? "secondaryLabel"}>
                  {getCustomAIProviderName(aiProfile)}
                </Text>
              </HStack>
            </AppNavigationLink>
          ) : null}
        </DisclosureGroup>
      </Section>

      {/* 6. 桌面组件 */}
      <Section
        footer={
          expanded.widgets ? (
            <Text>
              您可在上方按不同尺寸选择默认内容源；若在桌面长按小组件选择「编辑小组件」，亦可在「参数」栏输入关键词进行单个小组件个性化覆盖（支持输入：日榜、周榜、月榜、关注、推荐、特辑）。
            </Text>
          ) : undefined
        }
      >
        <DisclosureGroup
          isExpanded={expanded.widgets}
          onChanged={(v) => setExpandedKey("widgets", v)}
          label={
            <HStack spacing={10} alignment="center">
              <Image systemName="square.grid.2x2.fill" font="body" foregroundStyle="systemGreen" frame={{ width: 24, alignment: "center" }} />
              <Text font="headline">桌面组件</Text>
              <Spacer />
              {!expanded.widgets ? (
                <Text font="footnote" foregroundStyle="tertiaryLabel">
                  {Device.isiPad ? formatWidgetSummary(settings) : "展开"}
                </Text>
              ) : null}
            </HStack>
          }
        >
          <Picker
            title="小型小组件"
            value={Device.isiPad ? settings.widgetSourceSmallIpad : settings.widgetSourceSmallIos}
            onChanged={(value: string) => {
              update(
                Device.isiPad
                  ? { widgetSourceSmallIpad: value as WidgetDefaultSource }
                  : { widgetSourceSmallIos: value as WidgetDefaultSource }
              )
              try {
                populateWidgetPool(value).catch(() => {})
                Widget.reloadAll()
              } catch {}
            }}
          >
            {WIDGET_OPTIONS}
          </Picker>

          <Picker
            title="中型小组件"
            value={Device.isiPad ? settings.widgetSourceMediumIpad : settings.widgetSourceMediumIos}
            onChanged={(value: string) => {
              update(
                Device.isiPad
                  ? { widgetSourceMediumIpad: value as WidgetDefaultSource }
                  : { widgetSourceMediumIos: value as WidgetDefaultSource }
              )
              try {
                populateWidgetPool(value).catch(() => {})
                Widget.reloadAll()
              } catch {}
            }}
          >
            {WIDGET_OPTIONS}
          </Picker>

          <Picker
            title="大型小组件"
            value={Device.isiPad ? settings.widgetSourceLargeIpad : settings.widgetSourceLargeIos}
            onChanged={(value: string) => {
              update(
                Device.isiPad
                  ? { widgetSourceLargeIpad: value as WidgetDefaultSource }
                  : { widgetSourceLargeIos: value as WidgetDefaultSource }
              )
              try {
                populateWidgetPool(value).catch(() => {})
                Widget.reloadAll()
              } catch {}
            }}
          >
            {WIDGET_OPTIONS}
          </Picker>

          {Device.isiPad && (
            <Picker
              title="超大小组件"
              value={settings.widgetSourceExtraLargeIpad}
              onChanged={(value: string) => {
                update({ widgetSourceExtraLargeIpad: value as WidgetDefaultSource })
                try {
                  populateWidgetPool(value).catch(() => {})
                  Widget.reloadAll()
                } catch {}
              }}
            >
              {WIDGET_OPTIONS}
            </Picker>
          )}

          <Picker
            title="竖向小组件"
            value={Device.isiPad ? settings.widgetSourceExtraLargePortraitIpad : settings.widgetSourceExtraLargePortraitIos}
            onChanged={(value: string) => {
              update(
                Device.isiPad
                  ? { widgetSourceExtraLargePortraitIpad: value as WidgetDefaultSource }
                  : { widgetSourceExtraLargePortraitIos: value as WidgetDefaultSource }
              )
              try {
                populateWidgetPool(value).catch(() => {})
                Widget.reloadAll()
              } catch {}
            }}
          >
            {WIDGET_OPTIONS}
          </Picker>

          <HStack spacing={8} alignment="center">
            <Text font="body">桌面小组件</Text>
            <Spacer />
            <Button
              buttonStyle="glass"
              controlSize="small"
              action={() => {
                triggerHaptic("light")
                refreshAllWidgets()
                  .then(() => {
                    setWidgetRefreshed()
                  })
                  .catch(() => {
                    try {
                      Widget.reloadAll()
                      setWidgetRefreshed()
                    } catch {}
                  })
              }}
            >
              {widgetRefreshed ? (
                <HStack spacing={4} alignment="center">
                  <Text font="body">已刷新</Text>
                  <Image
                    systemName="checkmark"
                    font="subheadline"
                    fontWeight="bold"
                    foregroundStyle="systemGreen"
                  />
                </HStack>
              ) : (
                <Text font="body">立即刷新</Text>
              )}
            </Button>
          </HStack>
        </DisclosureGroup>
      </Section>

      {/* 7. 图片质量 */}
      <Section>
        <DisclosureGroup
          isExpanded={expanded.quality}
          onChanged={(v) => setExpandedKey("quality", v)}
          label={
            <HStack spacing={10} alignment="center">
              <Image systemName="photo.on.rectangle.angled" font="body" foregroundStyle="systemTeal" frame={{ width: 24, alignment: "center" }} />
              <Text font="headline">图片质量</Text>
              <Spacer />
              {!expanded.quality ? (
                <Text font="footnote" foregroundStyle="tertiaryLabel">
                  {`流:${(Device.isiPad ? settings.feedImageQualityIpad : settings.feedImageQualityIos) === "medium" ? "中等" : "大图"}·详:${(Device.isiPad ? settings.detailImageQualityIpad : settings.detailImageQualityIos) === "large" ? "大图" : "原图"}·载:${(Device.isiPad ? settings.downloadImageQualityIpad : settings.downloadImageQualityIos) === "large" ? "大图" : "原图"}`}
                </Text>
              ) : null}
            </HStack>
          }
        >
          <Picker
            title="瀑布流"
            value={Device.isiPad ? settings.feedImageQualityIpad : settings.feedImageQualityIos}
            onChanged={(value: string) =>
              update(
                Device.isiPad
                  ? { feedImageQualityIpad: value as "medium" | "large" }
                  : { feedImageQualityIos: value as "medium" | "large" }
              )
            }
          >
            <Text tag="medium">中等</Text>
            <Text tag="large">大图</Text>
          </Picker>
          <Picker
            title="详情页面"
            value={Device.isiPad ? settings.detailImageQualityIpad : settings.detailImageQualityIos}
            onChanged={(value: string) =>
              update(
                Device.isiPad
                  ? { detailImageQualityIpad: value as "large" | "original" }
                  : { detailImageQualityIos: value as "large" | "original" }
              )
            }
          >
            {HIGH_RES_OPTIONS}
          </Picker>
          <Picker
            title="下载图片"
            value={Device.isiPad ? settings.downloadImageQualityIpad : settings.downloadImageQualityIos}
            onChanged={(value: string) =>
              update(
                Device.isiPad
                  ? { downloadImageQualityIpad: value as "large" | "original" }
                  : { downloadImageQualityIos: value as "large" | "original" }
              )
            }
          >
            {HIGH_RES_OPTIONS}
          </Picker>
        </DisclosureGroup>
      </Section>

      {/* 8. 网络连接 */}
      <Section
        footer={
          expanded.network ? (
            <Text>
              图片镜像采用开源 CDN 缓存，完全匿名且不携带任何账号凭据，如需要节省代理流量，请在您的代理客户端添加以下规则 : DOMAIN,i.pixiv.re,DIRECT。API 网关供自定义反代节点使用。
            </Text>
          ) : undefined
        }
      >
        <DisclosureGroup
          isExpanded={expanded.network}
          onChanged={(v) => setExpandedKey("network", v)}
          label={
            <HStack spacing={10} alignment="center">
              <Image systemName="network" font="body" foregroundStyle="systemIndigo" frame={{ width: 24, alignment: "center" }} />
              <Text font="headline">网络连接</Text>
              <Spacer />
              {!expanded.network ? (
                <Text font="footnote" foregroundStyle="tertiaryLabel">
                  {`图片:${settings.imageSourceMode === "pixiv_re" ? "镜像" : settings.imageSourceMode === "custom" ? "自定义" : "官方"}·网关:${settings.apiGatewayMode === "custom" ? "自定义" : "官方"}`}
                </Text>
              ) : null}
            </HStack>
          }
        >
          <Picker
            title="图片源"
            value={settings.imageSourceMode || "official"}
            onChanged={(value: string) =>
              update({ imageSourceMode: value as "official" | "pixiv_re" | "custom" })
            }
          >
            <Text tag="official">官方</Text>
            <Text tag="pixiv_re">Pixiv.re 镜像</Text>
            <Text tag="custom">自定义</Text>
          </Picker>
          {settings.imageSourceMode === "custom" ? (
            <TextField
              title="自定义图片源"
              prompt="https://i.pximg.net"
              value={settings.customImageBaseUrl || ""}
              onChanged={(v) => update({ customImageBaseUrl: v.trim() })}
            />
          ) : null}

          <Picker
            title="API 网关"
            value={settings.apiGatewayMode || "official"}
            onChanged={(value: string) =>
              update({ apiGatewayMode: value as "official" | "custom" })
            }
          >
            <Text tag="official">官方</Text>
            <Text tag="custom">自定义</Text>
          </Picker>
          {settings.apiGatewayMode === "custom" ? (
            <>
              <TextField
                title="API 网关"
                prompt="https://app-api.pixiv.net"
                value={settings.customApiBaseUrl || ""}
                onChanged={(v) => update({ customApiBaseUrl: v.trim() })}
              />
              <TextField
                title="OAuth 认证网关"
                prompt="https://oauth.secure.pixiv.net"
                value={settings.customOauthBaseUrl || ""}
                onChanged={(v) => update({ customOauthBaseUrl: v.trim() })}
              />
              <TextField
                title="账号服务网关"
                prompt="https://accounts.pixiv.net"
                value={settings.customAccountBaseUrl || ""}
                onChanged={(v) => update({ customAccountBaseUrl: v.trim() })}
              />
              <TextField
                title="网页服务网关"
                prompt="https://www.pixiv.net"
                value={settings.customWebBaseUrl || ""}
                onChanged={(v) => update({ customWebBaseUrl: v.trim() })}
              />
            </>
          ) : null}
        </DisclosureGroup>
      </Section>

      {/* 9. 下载存储 */}
      <Section
        footer={
          expanded.download ? (
            <Text>
              {settings.downloadStorageMode === "icloud"
                ? `iCloud 存储模式下，图片默认保存在${settings.downloadPhotoAlbumName || "Pix-Scripting"}相簿中，请在「照片」App查看；文件默认保存在 /Scripting/Pix-Scripting 目录中，可在各设备间同步，请在「文件」App 查看。`
                : settings.downloadCustomDirectoryPath
                ? `图片默认保存在${settings.downloadPhotoAlbumName || "Pix-Scripting"}相簿中，请在「照片」App查看；文件保存在 ${settings.downloadCustomDirectoryPath} 目录中，请在「文件」App 查看。`
                : `图片默认保存在${settings.downloadPhotoAlbumName || "Pix-Scripting"}相簿中，请在「照片」App查看；文件默认保存在 /Scripting/Pix-Scripting 目录中，请在「文件」App 查看。`}
            </Text>
          ) : undefined
        }
      >
        <DisclosureGroup
          isExpanded={expanded.download}
          onChanged={(v) => setExpandedKey("download", v)}
          label={
            <HStack spacing={10} alignment="center">
              <Image systemName="square.and.arrow.down.fill" font="body" foregroundStyle="systemCyan" frame={{ width: 24, alignment: "center" }} />
              <Text font="headline">下载存储</Text>
              <Spacer />
              {!expanded.download ? (
                <Text font="footnote" foregroundStyle="tertiaryLabel">
                  {settings.downloadStorageMode === "icloud" ? "iCloud" : "本地存储"}
                </Text>
              ) : null}
            </HStack>
          }
        >
          <Picker
            title="动图导出格式"
            value={settings.ugoiraExportFormat}
            onChanged={(value: string) =>
              update({ ugoiraExportFormat: value as "mp4" | "gif" })
            }
          >
            <Text tag="mp4">MP4 视频</Text>
            <Text tag="gif">GIF 动图</Text>
          </Picker>

          <Picker
            title="存储模式"
            value={settings.downloadStorageMode}
            onChanged={(value: string) =>
              update({ downloadStorageMode: value as "local" | "icloud" })
            }
          >
            <Text tag="local">本地存储</Text>
            <Text tag="icloud">iCloud</Text>
          </Picker>

          {settings.downloadStorageMode === "local" ? (
            <HStack spacing={8}>
              <VStack alignment="leading" spacing={2}>
                <Text font="body">本地存储目录</Text>
                <Text font="caption" foregroundStyle="secondaryLabel" lineLimit={1}>
                  {settings.downloadCustomDirectoryPath || "/Scripting/Pix-Scripting"}
                </Text>
              </VStack>
              <Spacer />
              {settings.downloadCustomDirectoryBookmark ? (
                <Button
                  buttonStyle="plain"
                  foregroundStyle="systemRed"
                  action={() => {
                    update({
                      downloadCustomDirectoryBookmark: null,
                      downloadCustomDirectoryPath: null,
                    })
                  }}
                >
                  <Image systemName="arrow.counterclockwise" />
                </Button>
              ) : null}
              <Button
                buttonStyle="plain"
                foregroundStyle={customTint ?? "systemBlue"}
                action={async () => {
                  try {
                    const res = await DocumentPicker.pickDirectoryBookmark({
                      preferredName: "Pixiv_Download_Dir",
                    })
                    if (res && res.bookmarkName) {
                      update({
                        downloadCustomDirectoryBookmark: res.bookmarkName,
                        downloadCustomDirectoryPath: res.path,
                      })
                    }
                  } catch (err: any) {
                    console.log("pickDirectoryBookmark error:", err?.message ?? err)
                  }
                }}
              >
                <Image systemName="folder.badge.plus" />
              </Button>
            </HStack>
          ) : null}

          <HStack spacing={8}>
            <Text font="body">相簿名称</Text>
            <Spacer />
            <Button
              buttonStyle="plain"
              action={async () => {
                try {
                  const currentName = settings.downloadPhotoAlbumName || "Pix-Scripting"
                  const nextName = await Dialog.prompt({
                    title: "修改相簿名称",
                    message: "插画和动图保存至相册时将自动归类到此相簿",
                    defaultValue: currentName,
                    placeholder: "请输入相簿名称",
                    confirmLabel: "保存",
                    cancelLabel: "取消",
                  })
                  if (nextName !== null && nextName.trim().length > 0) {
                    update({ downloadPhotoAlbumName: nextName.trim() })
                  }
                } catch (e: any) {
                  console.log("prompt album name error:", e?.message ?? e)
                }
              }}
            >
              <HStack spacing={4} alignment="center">
                <Text font="body" foregroundStyle={customTint ?? "secondaryLabel"}>
                  {settings.downloadPhotoAlbumName || "Pix-Scripting"}
                </Text>
                <Image systemName="pencil" font="caption" foregroundStyle={customTint ?? "tertiaryLabel"} />
              </HStack>
            </Button>
          </HStack>

          <AppNavigationLink value="downloadManager">
            <HStack spacing={8} alignment="center">
              <Text font="body">下载与文件管理</Text>
              <Spacer />
              <Text font="caption" foregroundStyle={customTint ?? "secondaryLabel"}>
                分类浏览与清理
              </Text>
            </HStack>
          </AppNavigationLink>
        </DisclosureGroup>
      </Section>

      {/* 9. 浏览记录 */}
      <Section>
        <DisclosureGroup
          isExpanded={expanded.history}
          onChanged={(v) => setExpandedKey("history", v)}
          label={
            <HStack spacing={10} alignment="center">
              <Image systemName="clock.arrow.circlepath" font="body" foregroundStyle="systemBrown" frame={{ width: 24, alignment: "center" }} />
              <Text font="headline">浏览记录</Text>
              <Spacer />
              {!expanded.history ? (
                <Text font="footnote" foregroundStyle="tertiaryLabel">
                  {settings.recordHistory ? `${historyTotal} 条` : "已关闭"}
                </Text>
              ) : null}
            </HStack>
          }
        >
          <Toggle title="记录浏览历史" value={settings.recordHistory} onChanged={(value) => update({ recordHistory: value })} />
          <HStack spacing={8}>
            <Text>当前记录数量</Text>
            <Spacer />
            <Text font="body" foregroundStyle={customTint ?? "secondaryLabel"}>{`${historyTotal} 条`}</Text>
            <Button
              action={() => {}}
              buttonStyle="glass"
              frame={{ width: 30, height: 30 }}
              clipShape={{ type: "rect", cornerRadius: 15 }}
              contentShape="rect"
              contextMenu={{
                menuItems: (
                  <Group>
                    <Button
                      title="清除全部浏览历史"
                      systemImage="trash"
                      role="destructive"
                      action={clearAllHistory}
                    />
                  </Group>
                ),
              }}
            >
              <Image systemName={historyCleared ? "checkmark" : "trash"} foregroundStyle={historyCleared ? "systemGreen" : "systemRed"} />
            </Button>
          </HStack>
        </DisclosureGroup>
      </Section>

      {/* 10. 缓存管理 */}
      <Section>
        <DisclosureGroup
          isExpanded={expanded.cache}
          onChanged={(v) => {
            setExpandedKey("cache", v)
          }}
          label={
            <HStack spacing={10} alignment="center">
              <Image systemName="internaldrive.fill" font="body" foregroundStyle="systemGray" frame={{ width: 24, alignment: "center" }} />
              <Text font="headline">缓存管理</Text>
              <Spacer />
              {!expanded.cache ? (
                <Text font="footnote" foregroundStyle="tertiaryLabel">
                  {cacheSize == null ? "计算中…" : formatSize(cacheSize)}
                </Text>
              ) : null}
            </HStack>
          }
        >
          <Picker title="图片缓存上限" value={settings.cacheLimitMB == null ? "unlimited" : String(settings.cacheLimitMB)} onChanged={(value: string) => {
            const cacheLimitMB = value === "unlimited" ? null : Number(value)
            update({ cacheLimitMB })
            // 修剪已改为分片异步执行，收敛后再统计；立即统计会读到清理前的旧值。
            // 第二个参数让动图半边也跳过 60 秒限频：改额度是明确的「立刻回收」意图。
            enforceCacheLimit(() => refreshCacheSize(), true)
          }}>
            {CACHE_LIMIT_VALUES.map((limit) => <Text key={limit} tag={String(limit)}>{limit}M</Text>)}
            <Text tag="unlimited">无限</Text>
          </Picker>
          <HStack spacing={8}>
            <Text>当前缓存占用</Text>
            <Spacer />
            <Text font="body" foregroundStyle={customTint ?? "secondaryLabel"}>{cacheSize == null ? "计算中…" : formatSize(cacheSize)}</Text>
            <Button
              action={() => {}}
              buttonStyle="glass"
              frame={{ width: 30, height: 30 }}
              clipShape={{ type: "rect", cornerRadius: 15 }}
              contentShape="rect"
              contextMenu={{
                menuItems: (
                  <Group>
                    <Button
                      title="清除全部图片缓存"
                      systemImage="trash"
                      role="destructive"
                      action={clearAllCaches}
                    />
                  </Group>
                ),
              }}
            >
              <Image systemName={cacheCleared ? "checkmark" : "trash"} foregroundStyle={cacheCleared ? "systemGreen" : "systemRed"} />
            </Button>
          </HStack>
        </DisclosureGroup>
      </Section>

      {/* 11. 调试高级 */}
      {settings.advancedSettingsUnlocked ? (
        <Section>
          <DisclosureGroup
            isExpanded={expanded.debug}
            onChanged={(v) => setExpandedKey("debug", v)}
            label={
              <HStack spacing={10} alignment="center">
                <Image systemName="wrench.and.screwdriver.fill" font="body" foregroundStyle="systemRed" frame={{ width: 24, alignment: "center" }} />
                <Text font="headline">调试高级</Text>
                <Spacer />
                {!expanded.debug ? (
                  <Text font="footnote" foregroundStyle="tertiaryLabel">
                    {settings.geminiCustomParamsEnabled
                      ? `${DEBUG_PARAM_BASE_COUNT + DEBUG_GEMINI_PARAM_COUNT} 项参数 (含Gemini)`
                      : `${DEBUG_PARAM_BASE_COUNT} 项参数`}
                  </Text>
                ) : null}
              </HStack>
            }
          >
            <Toggle
              value={settings.novelImmersiveReaderEnabled}
              onChanged={(val) => update({ novelImmersiveReaderEnabled: val })}
            >
              <VStack alignment="leading" spacing={2}>
                <Text font="body">小说沉浸阅读入口</Text>
                <Text font="caption" foregroundStyle="secondaryLabel">
                  正文页纯净全屏阅读入口
                </Text>
              </VStack>
            </Toggle>
            <Toggle
              value={settings.mockFreeUser}
              onChanged={(val) => update({ mockFreeUser: val })}
            >
              <VStack alignment="leading" spacing={2}>
                <Text font="body">模拟普通用户</Text>
                {settings.mockFreeUser ? (
                  <Text font="caption" foregroundStyle="secondaryLabel">
                    已开启模拟普通用户
                  </Text>
                ) : null}
              </VStack>
            </Toggle>
            <AdvancedNumberRow customTint={customTint}
              title="小组件池大小"
              unit="张"
              value={settings.widgetPoolCapacity}
              defaultValue={30}
              min={10}
              max={30}
              onSave={(val) => update({ widgetPoolCapacity: val })}
            />
            <AdvancedNumberRow customTint={customTint}
              title="小组件刷新时长"
              unit="min"
              value={settings.widgetReloadIntervalMinutes}
              defaultValue={60}
              min={1}
              max={1440}
              onSave={(val) => update({ widgetReloadIntervalMinutes: val })}
            />
            <AdvancedNumberRow customTint={customTint}
              title="图片并发总数"
              unit="张"
              value={settings.imageBatchConcurrency}
              defaultValue={30}
              min={1}
              max={90}
              onSave={(val) => update({ imageBatchConcurrency: val })}
            />
            <AdvancedNumberRow customTint={customTint}
              title="前台并发窗口"
              unit="张"
              value={settings.imageForegroundConcurrency}
              defaultValue={10}
              min={1}
              max={30}
              onSave={(val) => update({ imageForegroundConcurrency: val })}
            />
            <AdvancedNumberRow customTint={customTint}
              title="后台预取并发"
              unit="张"
              value={settings.imagePrefetchConcurrency}
              defaultValue={15}
              min={0}
              max={30}
              onSave={(val) => update({ imagePrefetchConcurrency: val })}
            />
            <Toggle
              value={settings.enableViewportPreemption}
              onChanged={(val: boolean) => update({ enableViewportPreemption: val })}
            >
              <VStack alignment="leading" spacing={2}>
                <Text font="body">视口动态抢占</Text>
                <Text font="caption" foregroundStyle="secondaryLabel">
                  快速滑停时当前视口卡片优先插队下载
                </Text>
              </VStack>
            </Toggle>
            <AdvancedNumberRow customTint={customTint}
              title="图片翻译并发数"
              unit="张"
              value={settings.aiTranslateConcurrency}
              defaultValue={4}
              min={1}
              max={6}
              onSave={(val) => update({ aiTranslateConcurrency: val })}
            />
            <AdvancedNumberRow customTint={customTint}
              title="淡入动画时长"
              unit="ms"
              value={settings.imageFadeInDuration}
              defaultValue={80}
              min={1}
              max={500}
              onSave={(val) => update({ imageFadeInDuration: val })}
            />
            <AdvancedNumberRow customTint={customTint}
              title="模糊消融时长"
              unit="ms"
              value={settings.blurCrossFadeDuration}
              defaultValue={80}
              min={0}
              max={250}
              onSave={(val) => update({ blurCrossFadeDuration: val })}
            />
            <AdvancedNumberRow customTint={customTint}
              title="模糊消融半径"
              unit="pt"
              value={settings.blurCrossFadeRadius}
              defaultValue={2}
              min={0}
              max={30}
              allowFloat={true}
              onSave={(val) => update({ blurCrossFadeRadius: val })}
            />
            <AdvancedNumberRow customTint={customTint}
              title="锐化动画时长"
              unit="ms"
              value={settings.sharpenFadeDuration}
              defaultValue={80}
              min={0}
              max={250}
              onSave={(val) => update({ sharpenFadeDuration: val })}
            />
            <AdvancedNumberRow customTint={customTint}
              title="锐化失焦半径"
              unit="pt"
              value={settings.sharpenBlurRadius}
              defaultValue={0.3}
              min={0}
              max={8}
              allowFloat={true}
              onSave={(val) => update({ sharpenBlurRadius: val })}
            />
            <AdvancedNumberRow customTint={customTint}
              title="背景预热时长"
              unit="ms"
              value={settings.backgroundPreheatDuration}
              defaultValue={1000}
              min={0}
              max={2000}
              onSave={(val) => update({ backgroundPreheatDuration: val })}
            />
            <AdvancedNumberRow customTint={customTint}
              title="加载动画时长"
              unit="ms"
              value={settings.loadingAnimationDuration}
              defaultValue={400}
              min={0}
              max={10000}
              onSave={(val) => update({ loadingAnimationDuration: val })}
            />
            <AdvancedNumberRow customTint={customTint}
              title="小说加载时长"
              unit="ms"
              value={settings.novelLoadingDuration}
              defaultValue={1000}
              min={0}
              max={5000}
              onSave={(val) => update({ novelLoadingDuration: val })}
            />
            <AdvancedNumberRow customTint={customTint}
              title="启动动画时长"
              subtitle="基准时长，首图未就绪时自动延长"
              unit="ms"
              value={settings.launchAnimationDuration}
              defaultValue={1500}
              min={0}
              max={10000}
              onSave={(val) => update({ launchAnimationDuration: val })}
            />
            <AdvancedNumberRow customTint={customTint}
              title="作品流底垫高度"
              subtitle="流末尾避让底栏间距"
              unit="pt"
              value={settings.feedBottomInset}
              defaultValue={96}
              min={0}
              max={200}
              onSave={(val) => update({ feedBottomInset: val })}
            />
            <Toggle
              title="启用自定义 Gemini 物理参数"
              value={settings.geminiCustomParamsEnabled}
              onChanged={(val) => update({ geminiCustomParamsEnabled: val })}
            />
            {settings.geminiCustomParamsEnabled ? (
              <>
                <AdvancedNumberRow customTint={customTint}
                  title="Gemini 换色周期"
                  unit="ms"
                  value={settings.geminiTransitionIntervalMs}
                  defaultValue={2000}
                  min={500}
                  max={10000}
                  onSave={(val) => update({ geminiTransitionIntervalMs: val })}
                />
                <AdvancedNumberRow customTint={customTint}
                  title="Gemini 插值时长"
                  unit="ms"
                  value={settings.geminiTransitionDurationMs}
                  defaultValue={1800}
                  min={300}
                  max={9000}
                  onSave={(val) => update({ geminiTransitionDurationMs: val })}
                />
                <AdvancedNumberRow customTint={customTint}
                  title="Gemini 旋转周期"
                  unit="s"
                  value={settings.geminiRotationPeriodSec}
                  defaultValue={7}
                  min={0}
                  max={60}
                  onSave={(val) => update({ geminiRotationPeriodSec: val })}
                />
                <AdvancedNumberRow customTint={customTint}
                  title="Gemini 摆动周期"
                  unit="ms"
                  value={settings.geminiSwingDurationMs}
                  defaultValue={3800}
                  min={1000}
                  max={15000}
                  onSave={(val) => update({ geminiSwingDurationMs: val })}
                />
                <AdvancedNumberRow customTint={customTint}
                  title="Gemini 垂直质心"
                  unit="pt"
                  value={settings.geminiCenterOffsetY}
                  defaultValue={-200}
                  min={-350}
                  max={-50}
                  onSave={(val) => update({ geminiCenterOffsetY: val })}
                />
                <AdvancedNumberRow customTint={customTint}
                  title="Gemini 两翼外展"
                  unit="pt"
                  value={settings.geminiWingOffsetX}
                  defaultValue={95}
                  min={30}
                  max={200}
                  onSave={(val) => update({ geminiWingOffsetX: val })}
                />
                <AdvancedNumberRow customTint={customTint}
                  title="Gemini 摆动幅度"
                  unit="pt"
                  value={settings.geminiSwingDistance}
                  defaultValue={40}
                  min={5}
                  max={120}
                  onSave={(val) => update({ geminiSwingDistance: val })}
                />
                <AdvancedNumberRow customTint={customTint}
                  title="Gemini 弥散模糊"
                  unit="pt"
                  value={settings.geminiBlurRadius}
                  defaultValue={100}
                  min={30}
                  max={200}
                  onSave={(val) => update({ geminiBlurRadius: val })}
                />
                <AdvancedNumberRow customTint={customTint}
                  title="Gemini 能量提亮"
                  unit="%"
                  value={settings.geminiLuminousBoostRatio}
                  defaultValue={25}
                  min={0}
                  max={100}
                  onSave={(val) => update({ geminiLuminousBoostRatio: val })}
                />
                <AdvancedNumberRow customTint={customTint}
                  title="Gemini 浅色浓度"
                  unit="%"
                  value={settings.geminiLightModeAlphaRatio}
                  defaultValue={52}
                  min={10}
                  max={100}
                  onSave={(val) => update({ geminiLightModeAlphaRatio: val })}
                />
              </>
            ) : null}
          </DisclosureGroup>
        </Section>
      ) : null}
    </List>
  </ZStack>
  )
}

function formatWidgetSummary(settings: any): string {
  const s = sourceLabel(Device.isiPad ? settings.widgetSourceSmallIpad : settings.widgetSourceSmallIos)
  const m = sourceLabel(Device.isiPad ? settings.widgetSourceMediumIpad : settings.widgetSourceMediumIos)
  const l = sourceLabel(Device.isiPad ? settings.widgetSourceLargeIpad : settings.widgetSourceLargeIos)
  const v = sourceLabel(Device.isiPad ? settings.widgetSourceExtraLargePortraitIpad : settings.widgetSourceExtraLargePortraitIos)
  if (Device.isiPad) {
    const xl = sourceLabel(settings.widgetSourceExtraLargeIpad)
    return `小:${s}·中:${m}·大:${l}·超大:${xl}·竖向:${v}`
  }
  return `小:${s}·中:${m}·大:${l}·竖向:${v}`
}

function sourceLabel(source?: string): string {
  switch (source) {
    case "ranking_day": return "日榜"
    case "ranking_week": return "周榜"
    case "ranking_month": return "月榜"
    case "follow": return "关注"
    case "recommend": return "推荐"
    case "pixivision": return "特辑"
    default: return "默认"
  }
}

function AdvancedNumberRow(props: {
  title: string
  subtitle?: string
  unit: string
  value: number
  defaultValue: number
  min?: number
  max?: number
  allowFloat?: boolean
  customTint?: Color
  onSave: (num: number) => void
}) {
  const { title, subtitle, unit, value, defaultValue, min = 0, max = 30000, allowFloat = false, customTint, onSave } = props
  const [text, setText] = useState(String(value ?? defaultValue))

  useEffect(() => {
    setText(String(value ?? defaultValue))
  }, [value, defaultValue])

  const sanitize = (raw: string) => {
    if (allowFloat) {
      let clean = raw.replace(/[^0-9.]/g, "")
      const parts = clean.split(".")
      if (parts.length > 2) {
        clean = parts[0] + "." + parts.slice(1).join("")
      }
      return clean
    }
    return raw.replace(/\D/g, "")
  }

  const commit = (inputStr: string) => {
    const clean = sanitize(inputStr)
    const raw = allowFloat ? parseFloat(clean) : parseInt(clean, 10)
    const finalVal = !isNaN(raw)
      ? Math.max(min, Math.min(max, allowFloat ? Math.round(raw * 10) / 10 : raw))
      : defaultValue
    setText(String(finalVal))
    onSave(finalVal)
  }

  return (
    <HStack alignment="center" spacing={8} frame={{ maxWidth: "infinity" }}>
      <VStack alignment="leading" spacing={2} layoutPriority={1}>
        <Text>{title}</Text>
        {subtitle ? (
          <Text font="caption2" foregroundStyle="secondaryLabel" lineLimit={1}>
            {subtitle}
          </Text>
        ) : null}
      </VStack>
      <Spacer />
      <HStack alignment="center" spacing={4} fixedSize={{ horizontal: true, vertical: false }}>
        <TextField
          label={<Text>{title}</Text>}
          prompt={String(defaultValue)}
          value={text}
          onChanged={(v: string) => {
            const sanitized = sanitize(v)
            setText(sanitized)
            if (sanitized && !sanitized.endsWith(".")) {
              const num = allowFloat ? parseFloat(sanitized) : parseInt(sanitized, 10)
              if (!isNaN(num)) {
                const clamped = Math.max(min, Math.min(max, allowFloat ? Math.round(num * 10) / 10 : num))
                onSave(clamped)
              }
            }
          }}
          onBlur={() => commit(text)}
          axis="horizontal"
          textFieldStyle="plain"
          multilineTextAlignment="trailing"
          foregroundStyle={customTint ?? "secondaryLabel"}
          frame={{ minWidth: 60, alignment: "trailing" }}
        />
        {unit ? (
          <Text font="body" foregroundStyle={customTint ?? "secondaryLabel"}>
            {unit}
          </Text>
        ) : null}
      </HStack>
    </HStack>
  )
}

export default SettingsView



