import {
  Button,
  HStack,
  Image,
  List,
  Picker,
  ProgressView,
  Section,
  Slider,
  Spacer,
  Text,
  Toggle,
  VStack,
  ZStack,
  useEffect,
  useState,
  type Color,
} from "scripting"
import { updateTagTranslationDatabase } from "../../api/tagTranslator"
import { APP_NAME, APP_VERSION } from "../../config"
import {
  clearImageCache,
  formatBytes,
  getDownloadsSizeBytes,
  getImageCacheSizeBytes,
  onImageCacheChanged,
} from "../../platform/cache"
import {
  hasFileSystemAccess,
  requestStoragePermissions,
} from "../../platform/capabilities"
import { triggerHaptic } from "../../platform/haptics"
import {
  clearHistory,
  clearSearchHistory,
  resetSettings,
  useAuth,
  useFilter,
  useHistory,
  useSearchHistory,
  useSettings,
  useTagTranslationMeta,
} from "../../store"
import {
  isFilterActive,
  type ColorSchemePreference,
  type GalleryHost,
  type GalleryListDisplayMode,
  type ReadingMode,
  type TopBarEffect,
} from "../../types"
import {
  ehAccentColor,
  GLASS_TINT_PRESETS,
  READING_MODE_LABELS_ZH,
  SPACING,
  unifiedTopBar,
} from "../theme"
import { FilterSheetView } from "../search/FilterSheetView"
import { AccountLoginSheet } from "./AccountLoginSheet"

export interface SettingsViewProps {
  openLoginNonce?: number
  onClose?: () => void
}

function formatDateTime(ts: number | null): string {
  if (!ts) return "尚未更新"
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function SettingsView(props: SettingsViewProps) {
  const { openLoginNonce, onClose } = props
  const [settings, updateSettings] = useSettings()
  const auth = useAuth()
  const tagMeta = useTagTranslationMeta()
  const [globalFilter] = useFilter("global")
  const history = useHistory()
  const searchHistory = useSearchHistory()

  const [activeSheet, setActiveSheet] = useState<"none" | "account" | "filter">("none")
  const [cacheBytes, setCacheBytes] = useState(() => getImageCacheSizeBytes())
  const [downloadsBytes, setDownloadsBytes] = useState(() => getDownloadsSizeBytes())
  const [fsGranted, setFsGranted] = useState(() => hasFileSystemAccess())
  const [requestingPerm, setRequestingPerm] = useState(false)
  const [clearingCache, setClearingCache] = useState(false)
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null)

  useEffect(() => {
    if (openLoginNonce && openLoginNonce > 0) {
      setActiveSheet("account")
    }
  }, [openLoginNonce])

  useEffect(() => {
    return onImageCacheChanged(() => {
      setCacheBytes(getImageCacheSizeBytes())
      setDownloadsBytes(getDownloadsSizeBytes())
    })
  }, [])

  function showToast(msg: string) {
    setFeedbackMsg(msg)
    setTimeout(() => {
      setFeedbackMsg((cur) => (cur === msg ? null : cur))
    }, 2600)
  }

  function handleHostChange(nextHost: GalleryHost) {
    if (nextHost === settings.host) return
    triggerHaptic("selection")
    if (nextHost === "exhentai" && !auth.exHentaiAccessible) {
      showToast("访问 ExHentai 需要先登录并配置有效 igneous Cookie")
      setActiveSheet("account")
      return
    }
    updateSettings({ host: nextHost })
  }

  async function handleUpdateTagDb() {
    if (tagMeta.isUpdating) return
    triggerHaptic("light")
    try {
      const updated = await updateTagTranslationDatabase({ force: true })
      triggerHaptic("success")
      showToast(`标签翻译库已更新（共 ${updated.count} 条）`)
    } catch (err: any) {
      triggerHaptic("error")
      showToast(err instanceof Error ? err.message : "标签翻译库更新失败")
    }
  }

  async function handleRequestStoragePermission() {
    if (requestingPerm) return
    setRequestingPerm(true)
    triggerHaptic("light")
    try {
      const granted = await requestStoragePermissions()
      setFsGranted(granted)
      setCacheBytes(getImageCacheSizeBytes())
      setDownloadsBytes(getDownloadsSizeBytes())
      if (granted) {
        triggerHaptic("success")
        showToast("已授权本地文件存储权限，磁盘缓存与离线下载已启用")
      } else {
        showToast("未获得文件读写权限，当前使用内存缓存运行")
      }
    } finally {
      setRequestingPerm(false)
    }
  }

  async function handleClearCache() {
    if (clearingCache) return
    setClearingCache(true)
    triggerHaptic("warning")
    try {
      await clearImageCache()
      setCacheBytes(getImageCacheSizeBytes())
      triggerHaptic("success")
      showToast("图片缓存已清空")
    } finally {
      setClearingCache(false)
    }
  }

  const globalFilterActive = isFilterActive(globalFilter)

  return (
    <ZStack
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      navigationTitle="设置"
      navigationBarTitleDisplayMode="inline"
      {...unifiedTopBar()}
      toolbar={{
        topBarLeading: onClose
          ? [
              <Button
                key="settings-close"
                title="关闭"
                systemImage="xmark"
                action={onClose}
              />,
            ]
          : undefined,
      }}
      sheet={{
        isPresented: activeSheet !== "none",
        onChanged: (presented: boolean) => {
          if (!presented) setActiveSheet("none")
        },
        content:
          activeSheet === "account" ? (
            <AccountLoginSheet onClose={() => setActiveSheet("none")} />
          ) : (
            <FilterSheetView
              initialScope="global"
              onClose={() => setActiveSheet("none")}
            />
          ),
      }}
    >
      <List listStyle="insetGroup">
        {feedbackMsg ? (
          <Section>
            <HStack alignment="center" spacing={8}>
              <Image
                systemName="checkmark.circle.fill"
                font="subheadline"
                foregroundStyle={ehAccentColor()}
              />
              <Text font="footnote" foregroundStyle="label">
                {feedbackMsg}
              </Text>
            </HStack>
          </Section>
        ) : null}

        {/* 1. Host & Account */}
        <Section
          header={<Text>站点与账号</Text>}
          footer={
            <Text>
              切换至 ExHentai 需要已登录且账号具备里站访问权限（有效 igneous Cookie）。
            </Text>
          }
        >
          <Picker
            title="当前站点"
            pickerStyle="segmented"
            value={settings.host}
            onChanged={(val: string) => handleHostChange(val as GalleryHost)}
          >
            <Text key="ehentai" tag="ehentai">E-Hentai</Text>
            <Text key="exhentai" tag="exhentai">ExHentai</Text>
          </Picker>

          <Button
            buttonStyle="plain"
            action={() => {
              triggerHaptic("light")
              setActiveSheet("account")
            }}
          >
            <HStack alignment="center" spacing={SPACING.md} padding={{ vertical: 4 }}>
              <Image
                systemName={
                  auth.isSignedIn
                    ? "person.crop.circle.badge.checkmark"
                    : "person.crop.circle"
                }
                font="title2"
                foregroundStyle={auth.isSignedIn ? ehAccentColor() : "secondaryLabel"}
              />
              <VStack alignment="leading" spacing={2}>
                <Text font="body" fontWeight="medium" foregroundStyle="label">
                  {auth.isSignedIn
                    ? auth.user.displayName || `UID: ${auth.cookies.ipb_member_id}`
                    : "登录账号 / 编辑 Cookie"}
                </Text>
                <Text font="caption" foregroundStyle="secondaryLabel">
                  {auth.isSignedIn
                    ? auth.exHentaiAccessible
                      ? "表站 + ExHentai 已授权"
                      : "仅 E-Hentai 已登录 · 点击管理 Cookie"
                    : "支持官方网页登录与手动导入 Cookie"}
                </Text>
              </VStack>
              <Spacer />
              <Image
                systemName="chevron.right"
                font="caption"
                foregroundStyle="tertiaryLabel"
              />
            </HStack>
          </Button>
        </Section>

        {/* 2. Tag Translation */}
        <Section
          header={<Text>中文标签翻译 (EhTagTranslation)</Text>}
          footer={
            <Text>
              {tagMeta.error
                ? `上次更新失败：${tagMeta.error}`
                : tagMeta.loaded
                  ? `已缓存 ${tagMeta.count} 条中文标签 · 更新于 ${formatDateTime(tagMeta.updatedAt)}`
                  : "当前使用内置基础词库；点击立即更新可下载完整 EhTagTranslation 简体中文数据库。"}
            </Text>
          }
        >
          <Toggle
            title="启用中文标签翻译"
            value={settings.translateTags}
            onChanged={(val: boolean) => updateSettings({ translateTags: val })}
          />
          <Toggle
            title="搜索时显示标签补全建议"
            value={settings.showTagSuggestions}
            onChanged={(val: boolean) => updateSettings({ showTagSuggestions: val })}
          />
          <Button
            disabled={tagMeta.isUpdating}
            action={() => void handleUpdateTagDb()}
          >
            <HStack alignment="center" spacing={8}>
              <Text foregroundStyle={ehAccentColor()}>
                {tagMeta.isUpdating ? "正在下载最新词库…" : "立即更新中文标签库"}
              </Text>
              <Spacer />
              {tagMeta.isUpdating ? (
                <ProgressView progressViewStyle="circular" />
              ) : (
                <Text font="caption" foregroundStyle="secondaryLabel" monospacedDigit={true}>
                  {tagMeta.count > 0 ? `${tagMeta.count} 条` : "内置"}
                </Text>
              )}
            </HStack>
          </Button>
        </Section>

        {/* 3. General & Content Filters */}
        <Section header={<Text>浏览与内容</Text>}>
          <Toggle
            title="优先显示日文标题"
            value={settings.displayJapaneseTitle}
            onChanged={(val: boolean) => updateSettings({ displayJapaneseTitle: val })}
          />
          <Toggle
            title="在画廊列表中显示标签"
            value={settings.showTagsInList}
            onChanged={(val: boolean) => updateSettings({ showTagsInList: val })}
          />
          {settings.showTagsInList ? (
            <Picker
              title="列表最多显示标签数"
              pickerStyle="menu"
              value={settings.maxTagsInList}
              onChanged={(val: number) => updateSettings({ maxTagsInList: val })}
            >
              <Text key="t3" tag={3}>3 个</Text>
              <Text key="t5" tag={5}>5 个</Text>
              <Text key="t6" tag={6}>6 个</Text>
              <Text key="t10" tag={10}>10 个</Text>
            </Picker>
          ) : null}
          <Toggle
            title="记录浏览历史"
            value={settings.recordHistory}
            onChanged={(val: boolean) => updateSettings({ recordHistory: val })}
          />
          <Button
            buttonStyle="plain"
            action={() => {
              triggerHaptic("light")
              setActiveSheet("filter")
            }}
          >
            <HStack alignment="center">
              <Text foregroundStyle="label">全局内容筛选器</Text>
              <Spacer />
              <Text
                font="footnote"
                foregroundStyle={globalFilterActive ? ehAccentColor() : "secondaryLabel"}
              >
                {globalFilterActive ? "已启用" : "未设置"}
              </Text>
              <Image
                systemName="chevron.right"
                font="caption"
                foregroundStyle="tertiaryLabel"
                padding={{ leading: 6 }}
              />
            </HStack>
          </Button>
        </Section>

        {/* 4. Reading Defaults */}
        <Section header={<Text>默认阅读设置</Text>}>
          <Picker
            title="阅读方向与模式"
            pickerStyle="menu"
            value={settings.readingMode}
            onChanged={(val: string) =>
              updateSettings({ readingMode: val as ReadingMode })
            }
          >
            <Text key="vertical" tag="vertical">{READING_MODE_LABELS_ZH.vertical}</Text>
            <Text key="ltr" tag="ltr">{READING_MODE_LABELS_ZH.ltr}</Text>
            <Text key="rtl" tag="rtl">{READING_MODE_LABELS_ZH.rtl}</Text>
            <Text key="dualLtr" tag="dualLtr">{READING_MODE_LABELS_ZH.dualLtr}</Text>
            <Text key="dualRtl" tag="dualRtl">{READING_MODE_LABELS_ZH.dualRtl}</Text>
          </Picker>

          <Toggle
            title="双页模式首页单独显示"
            value={settings.dualPageExceptCover}
            onChanged={(val: boolean) => updateSettings({ dualPageExceptCover: val })}
          />

          <Picker
            title="相邻页预加载数量"
            pickerStyle="menu"
            value={settings.prefetchPageCount}
            onChanged={(val: number) => updateSettings({ prefetchPageCount: val })}
          >
            <Text key="p2" tag={2}>2 页</Text>
            <Text key="p4" tag={4}>4 页</Text>
            <Text key="p6" tag={6}>6 页（推荐）</Text>
            <Text key="p10" tag={10}>10 页</Text>
          </Picker>

          <Toggle
            title="翻页时自动隐藏阅读器顶底栏"
            value={settings.readerAutoHideHud}
            onChanged={(val: boolean) => updateSettings({ readerAutoHideHud: val })}
          />
          <Toggle
            title="阅读器常驻页码角标"
            value={settings.showPageIndicatorInReader}
            onChanged={(val: boolean) =>
              updateSettings({ showPageIndicatorInReader: val })
            }
          />
        </Section>

        {/* 5. Appearance & Liquid Glass */}
        <Section header={<Text>外观与 Liquid Glass</Text>}>
          <Picker
            title="画廊列表布局"
            pickerStyle="segmented"
            value={settings.displayMode}
            onChanged={(val: string) => {
              triggerHaptic("selection")
              updateSettings({ displayMode: val as GalleryListDisplayMode })
            }}
          >
            <Text key="card" tag="card">详细卡片</Text>
            <Text key="grid" tag="grid">紧凑网格</Text>
          </Picker>

          <Picker
            title="主题外观"
            pickerStyle="menu"
            value={settings.colorScheme}
            onChanged={(val: string) =>
              updateSettings({ colorScheme: val as ColorSchemePreference })
            }
          >
            <Text key="system" tag="system">跟随系统</Text>
            <Text key="light" tag="light">浅色模式</Text>
            <Text key="dark" tag="dark">深色模式</Text>
          </Picker>

          <Picker
            title="顶栏滚动边缘雾效"
            pickerStyle="menu"
            value={settings.topBarEffect}
            onChanged={(val: string) =>
              updateSettings({ topBarEffect: val as TopBarEffect })
            }
          >
            <Text key="soft" tag="soft">柔和（推荐）</Text>
            <Text key="system" tag="system">跟随系统</Text>
            <Text key="tinted" tag="tinted">硬边界</Text>
            <Text key="clear" tag="clear">全透明</Text>
          </Picker>

          <Toggle
            title="Liquid Glass 交互弹性反馈"
            value={settings.glassInteractive}
            onChanged={(val: boolean) => updateSettings({ glassInteractive: val })}
          />

          <Toggle
            title="自定义 Liquid Glass 玻璃色调"
            value={settings.glassCustomTintEnabled}
            onChanged={(val: boolean) =>
              updateSettings({ glassCustomTintEnabled: val })
            }
          />

          {settings.glassCustomTintEnabled ? (
            <>
              <HStack alignment="center" spacing={10} padding={{ vertical: 4 }}>
                <Text font="subheadline" foregroundStyle="secondaryLabel">
                  预设色调
                </Text>
                <Spacer />
                {GLASS_TINT_PRESETS.map((preset) => {
                  const selected =
                    settings.glassTintColor.toLowerCase() === preset.hex.toLowerCase()
                  return (
                    <Button
                      key={preset.hex}
                      buttonStyle="plain"
                      action={() => {
                        triggerHaptic("selection")
                        updateSettings({ glassTintColor: preset.hex })
                      }}
                    >
                      <ZStack
                        frame={{ width: 26, height: 26 }}
                        background={{
                          style: preset.hex as Color,
                          shape: "circle",
                        }}
                      >
                        {selected ? (
                          <Image
                            systemName="checkmark"
                            font="caption2"
                            fontWeight="bold"
                            foregroundStyle="#FFFFFF"
                          />
                        ) : null}
                      </ZStack>
                    </Button>
                  )
                })}
              </HStack>

              <VStack alignment="leading" spacing={4}>
                <HStack>
                  <Text font="subheadline" foregroundStyle="secondaryLabel">
                    色调浓度
                  </Text>
                  <Spacer />
                  <Text
                    font="subheadline"
                    foregroundStyle="secondaryLabel"
                    monospacedDigit={true}
                  >
                    {Math.round(settings.glassTintStrength)}%
                  </Text>
                </HStack>
                <Slider
                  value={settings.glassTintStrength}
                  min={4}
                  max={35}
                  step={1}
                  onChanged={(val: number) =>
                    updateSettings({ glassTintStrength: Math.round(val) })
                  }
                />
              </VStack>
            </>
          ) : null}

          <Toggle
            title="触感反馈 (Haptics)"
            value={settings.hapticsEnabled}
            onChanged={(val: boolean) => updateSettings({ hapticsEnabled: val })}
          />
        </Section>

        {/* 6. Cache & Storage */}
        <Section
          header={<Text>缓存与存储</Text>}
          footer={
            <Text>
              {fsGranted
                ? "本地文件读写权限已授权，图片磁盘缓存与整本离线下载均可正常使用。"
                : "尚未授权本地文件读写权限（当前使用内存图片缓存）；授权后可持久化图片缓存并离线下载画廊。"}
            </Text>
          }
        >
          <HStack alignment="center" spacing={8}>
            <Image
              systemName={fsGranted ? "checkmark.shield.fill" : "folder.badge.questionmark"}
              font="subheadline"
              foregroundStyle={fsGranted ? ehAccentColor() : "systemOrange"}
            />
            <Text>文件读写权限</Text>
            <Spacer />
            {fsGranted ? (
              <Text font="footnote" foregroundStyle={ehAccentColor()}>
                已授权
              </Text>
            ) : (
              <Button
                title={requestingPerm ? "授权中…" : "立即授权"}
                buttonStyle="glassProminent"
                tint={ehAccentColor()}
                controlSize="mini"
                disabled={requestingPerm}
                action={() => void handleRequestStoragePermission()}
              />
            )}
          </HStack>

          <HStack>
            <Text>图片磁盘缓存</Text>
            <Spacer />
            <Text foregroundStyle="secondaryLabel" monospacedDigit={true}>
              {formatBytes(cacheBytes)}
            </Text>
          </HStack>

          <HStack>
            <Text>离线下载占用</Text>
            <Spacer />
            <Text foregroundStyle="secondaryLabel" monospacedDigit={true}>
              {formatBytes(downloadsBytes)}
            </Text>
          </HStack>

          <Picker
            title="图片缓存上限"
            pickerStyle="menu"
            value={settings.cacheLimitMB}
            onChanged={(val: number) => updateSettings({ cacheLimitMB: val })}
          >
            <Text key="c200" tag={200}>200 MB</Text>
            <Text key="c500" tag={500}>500 MB</Text>
            <Text key="c1000" tag={1000}>1 GB</Text>
            <Text key="c2000" tag={2000}>2 GB</Text>
          </Picker>

          <Button
            title={clearingCache ? "正在清理缓存…" : "清除图片缓存"}
            role="destructive"
            tint="systemRed"
            disabled={clearingCache}
            action={() => void handleClearCache()}
          />

          <Button
            title={`清除浏览历史 (${history.length})`}
            role="destructive"
            tint="systemRed"
            disabled={history.length === 0}
            action={() => {
              triggerHaptic("warning")
              clearHistory()
              showToast("浏览历史已清空")
            }}
          />

          <Button
            title={`清除搜索记录 (${searchHistory.length})`}
            role="destructive"
            tint="systemRed"
            disabled={searchHistory.length === 0}
            action={() => {
              triggerHaptic("warning")
              clearSearchHistory()
              showToast("搜索历史已清空")
            }}
          />

          <Button
            title="恢复默认设置"
            role="destructive"
            tint="systemRed"
            action={() => {
              triggerHaptic("warning")
              resetSettings()
              showToast("已恢复默认设置")
            }}
          />
        </Section>

        {/* 7. About */}
        <Section header={<Text>关于</Text>}>
          <HStack>
            <Text>应用名称</Text>
            <Spacer />
            <Text foregroundStyle="secondaryLabel">{APP_NAME}</Text>
          </HStack>
          <HStack>
            <Text>版本</Text>
            <Spacer />
            <Text foregroundStyle="secondaryLabel" monospacedDigit={true}>
              v{APP_VERSION}
            </Text>
          </HStack>
          <HStack>
            <Text>界面引擎</Text>
            <Spacer />
            <Text foregroundStyle="secondaryLabel">Native SwiftUI + Liquid Glass</Text>
          </HStack>
        </Section>
      </List>
    </ZStack>
  )
}
