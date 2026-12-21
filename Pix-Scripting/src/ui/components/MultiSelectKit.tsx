import {
  Button,
  Circle,
  FlowLayout,
  HStack,
  Image,
  Picker,
  ProgressView,
  ScrollView,
  Spacer,
  Text,
  TextField,
  Toggle,
  VStack,
  ZStack,
  type Color,
  useEffect,
  useMemo,
  useState,
} from "scripting"
import {
  addBookmark,
  addNovelBookmark,
  bookmarkDetail,
  bookmarkTags,
  novelBookmarkDetail,
  novelBookmarkTags,
  novelViewerData,
  removeBookmark,
  removeNovelBookmark,
  resolveWebBookmarkIds,
  webAddBookmarkTags,
  webEditBookmarkRestrict,
  webRemoveBookmarkTags,
  webRemoveBookmarks,
} from "../../api/pixiv"
import { session } from "../../api/session"
import {
  DownloadTaskManager,
  downloadIllustToAlbum,
  exportNovelToEpub,
  exportUgoiraToAlbum,
  notifyDownloadFilesChanged,
  yieldToMainThread,
} from "../../downloader"
import { triggerHaptic } from "../../platform/haptics"
import {
  notifyIllustBookmarkChanged,
  notifyNovelBookmarkChanged,
} from "../../store/bookmarkSync"
import { updateNovelHistoryBookmark } from "../../store/history"
import { loadSettings } from "../../store/settings"
import type {
  PixivIllustration,
  PixivNovel,
  PixivTag,
} from "../../types"
import { DockActionBar, type DockActionItem } from "../bottomAccessory"
import { appGlass, appGlassNoTint, appThemeColor } from "./glass"
import { sheetTopBar } from "./pageChrome"
import { shadowFloat } from "./shadow"
import { SheetScaffold } from "./SheetScaffold"
import { LoadingView } from "./StatusViews"
import { SelectableTagChip } from "./TagChip"

declare const Dialog: any

export type BatchBookmarkTagMode = "append" | "remove" | "replace" | "clear"

export interface BatchBookmarkOptions {
  restrict: "public" | "private"
  tags: string[]
  tagMode: BatchBookmarkTagMode
}

export interface BatchWebBookmarkContext {
  currentRestrict: "public" | "private"
  activeTag?: string | null
  indexHints?: ReadonlyArray<number>
}

export interface BatchOperationResult {
  successCount: number
  failedCount: number
  totalCount: number
  firstError?: string
  usedWebBatch?: boolean
}

interface BookmarkChipTag {
  name: string
  translated_name?: string
  count?: number
}

export async function confirmBatchAction(
  title: string,
  message: string,
  confirmLabel: string
): Promise<boolean> {
  if (typeof Dialog !== "undefined" && typeof Dialog.confirm === "function") {
    return Boolean(
      await Dialog.confirm({
        title,
        message,
        confirmLabel,
        cancelLabel: "取消",
      })
    )
  }
  return true
}

export async function alertBatchResult(title: string, message: string): Promise<void> {
  if (typeof Dialog !== "undefined" && typeof Dialog.alert === "function") {
    await Dialog.alert({ title, message })
  }
}

/**
 * 多选模式顶部导航栏：统一承载「取消 · 已选计数 · 完成」
 */
export function selectionToolbar(props: {
  selectedCount: number
  busyText?: string | null
  onCancel: () => void
  onDone: () => void
}) {
  const busy = Boolean(props.busyText)
  const titleText = props.busyText
    ? props.busyText
    : props.selectedCount > 0
      ? `已选 ${props.selectedCount} 项`
      : "选择项目"

  return {
    topBarLeading: (
      <Button
        key="multi-select-cancel"
        title="取消"
        disabled={busy}
        action={() => {
          triggerHaptic("selection")
          props.onCancel()
        }}
      />
    ),
    principal: (
      <HStack key="multi-select-title" alignment="center" spacing={6}>
        {busy ? <ProgressView progressViewStyle="circular" scaleEffect={0.8} /> : null}
        <Text font="headline" fontWeight="bold" lineLimit={1}>
          {titleText}
        </Text>
      </HStack>
    ),
    topBarTrailing: (
      <Button
        key="multi-select-done"
        title="完成"
        fontWeight="semibold"
        disabled={busy}
        action={() => {
          triggerHaptic("selection")
          props.onDone()
        }}
      />
    ),
  }
}

/**
 * 仅在未开启苹果音乐样式（经典布局）下使用的底部液态玻璃浮动操作胶囊。
 * 外观、尺寸与位置 1:1 对齐 iPad 分栏模式右侧作品区的 FloatingGlassCapsuleContainer。
 */
export function FloatingSelectionDock(props: {
  items: ReadonlyArray<DockActionItem>
}) {
  if (props.items.length === 0) return null
  return (
    <HStack
      alignment="center"
      frame={{ maxWidth: "infinity" }}
      padding={{ horizontal: 20, bottom: 6 }}
    >
      <HStack
        alignment="center"
        frame={{ maxWidth: 520 }}
        padding={{ horizontal: 16, vertical: 8 }}
        glassEffect={appGlassNoTint("capsule")}
        contentShape="capsule"
        shadow={shadowFloat}
      >
        <DockActionBar items={props.items} />
      </HStack>
    </HStack>
  )
}

/**
 * 批量编辑收藏（标签 + 公开/私密）与批量新增收藏共用 Sheet
 */
export function BatchBookmarkSheet(props: {
  kind: "illustration" | "novel"
  mode: "edit" | "add"
  selectedCount: number
  initialRestrict?: "public" | "private"
  sampleTags?: PixivTag[]
  onApply: (options: BatchBookmarkOptions) => Promise<void>
  onClose: () => void
  customTagColor?: Color
}) {
  const customTagColor: Color =
    props.customTagColor ?? (appThemeColor("systemBlue") as Color)
  const [availableTags, setAvailableTags] = useState<BookmarkChipTag[]>([])
  const [selectedTags, setSelectedTags] = useState<string[]>([])
  const [customTag, setCustomTag] = useState("")
  const [showCustomTagInput, setShowCustomTagInput] = useState(false)
  const [inputSeq, setInputSeq] = useState(0)
  const [restrict, setRestrict] = useState<"public" | "private">(
    props.initialRestrict ?? "public"
  )
  const [tagMode, setTagMode] = useState<BatchBookmarkTagMode>(
    props.mode === "edit" ? "append" : "replace"
  )
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const sampleTagList = useMemo(() => {
    const freq = new Map<string, { tag: PixivTag; count: number }>()
    for (const tag of props.sampleTags ?? []) {
      const name = tag?.name?.trim()
      if (!name) continue
      const existing = freq.get(name)
      if (existing) {
        existing.count += 1
      } else {
        freq.set(name, { tag, count: 1 })
      }
    }
    return Array.from(freq.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 12)
      .map((entry) => entry.tag)
  }, [props.sampleTags])

  useEffect(() => {
    let cancelled = false
    async function loadUserTags() {
      setLoading(true)
      const userID = session.userID
      if (!userID) {
        setLoading(false)
        return
      }
      try {
        const [publicPage, privatePage] = await Promise.all(
          props.kind === "illustration"
            ? [
                session.call((token) => bookmarkTags(userID, "public", token)),
                session.call((token) => bookmarkTags(userID, "private", token)),
              ]
            : [
                session.call((token) => novelBookmarkTags("public", token)),
                session.call((token) => novelBookmarkTags("private", token)),
              ]
        )
        if (cancelled) return
        const merged = new Map<string, BookmarkChipTag>()

        for (const tag of [...publicPage.items, ...privatePage.items]) {
          const trimmed = tag.name?.trim()
          if (!trimmed) continue
          const existing = merged.get(trimmed)
          if (existing) {
            existing.count = (existing.count ?? 0) + (tag.count ?? 0)
          } else {
            merged.set(trimmed, { name: trimmed, count: tag.count })
          }
        }

        for (const t of sampleTagList) {
          const trimmed = t?.name?.trim()
          if (!trimmed) continue
          const existing = merged.get(trimmed)
          if (existing) {
            if (!existing.translated_name && t.translated_name) {
              existing.translated_name = t.translated_name
            }
          } else {
            merged.set(trimmed, {
              name: trimmed,
              translated_name: t.translated_name ?? undefined,
            })
          }
        }

        setAvailableTags(Array.from(merged.values()).slice(0, 48))
      } catch {
        if (!cancelled) {
          setError("常用收藏标签加载失败，仍可手动输入标签保存")
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void loadUserTags()
    return () => {
      cancelled = true
    }
  }, [props.kind, sampleTagList])

  function toggleTag(name: string) {
    triggerHaptic("selection")
    setSelectedTags((current) =>
      current.includes(name)
        ? current.filter((tag) => tag !== name)
        : current.length >= 10
          ? current
          : [...current, name]
    )
  }

  function openCustomTagInput() {
    withAnimation(() => {
      setShowCustomTagInput(true)
      setInputSeq(Date.now())
    })
  }

  function addCustomTag() {
    const name = customTag.trim()
    if (!name || selectedTags.includes(name) || selectedTags.length >= 10) return
    triggerHaptic("selection")
    setAvailableTags((current) =>
      current.some((tag) => tag.name === name)
        ? current
        : [{ name, count: 0 }, ...current]
    )
    setSelectedTags((current) => [...current, name])
    setCustomTag("")
    withAnimation(() => {
      setShowCustomTagInput(false)
    })
  }

  async function handleConfirm() {
    if (saving) return
    const initialRestrict = props.initialRestrict ?? "public"
    if (props.mode === "edit") {
      const restrictChanged = restrict !== initialRestrict
      const hasTagMutation = tagMode === "clear" || selectedTags.length > 0
      // 无任何变动时静默忽略，直接关闭面板，不向服务器发请求
      if (!restrictChanged && !hasTagMutation) {
        props.onClose()
        return
      }
    }
    triggerHaptic("medium")
    setSaving(true)
    setError(null)
    try {
      await props.onApply({
        restrict,
        tags: tagMode === "clear" ? [] : selectedTags,
        tagMode: props.mode === "edit" ? tagMode : "replace",
      })
      props.onClose()
    } catch (e: any) {
      setError(e?.message || "批量保存失败，请重试")
    } finally {
      setSaving(false)
    }
  }

  const sheetTitle =
    props.mode === "edit"
      ? `编辑 ${props.selectedCount} 项收藏`
      : `收藏 ${props.selectedCount} 项作品`

  return (
    <SheetScaffold>
      <VStack
        alignment="leading"
        spacing={0}
        frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
        {...sheetTopBar()}
        navigationTitle={sheetTitle}
        navigationBarTitleDisplayMode="inline"
        toolbar={{
          topBarLeading: (
            <Button key="batch-bookmark-close" disabled={saving} action={props.onClose}>
              <Image systemName="xmark" />
            </Button>
          ),
          topBarTrailing: (
            <Button
              key="batch-bookmark-confirm"
              disabled={saving}
              action={() => void handleConfirm()}
            >
              {saving ? (
                <ProgressView progressViewStyle="circular" />
              ) : (
                <Image
                  systemName={props.mode === "add" ? "heart.fill" : "checkmark"}
                  foregroundStyle={props.mode === "add" ? "systemPink" : customTagColor}
                />
              )}
            </Button>
          ),
        }}
      >
        {error ? (
          <Text
            font="footnote"
            foregroundStyle="systemRed"
            padding={{ horizontal: 16, top: 4, bottom: 6 }}
          >
            {error}
          </Text>
        ) : null}

        {loading ? (
          <LoadingView />
        ) : (
          <ScrollView
            frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
            presentationContentInteraction="scrolls"
            safeAreaInset={
              showCustomTagInput && tagMode !== "clear"
                ? {
                    bottom: {
                      content: (
                        <VStack
                          padding={{ horizontal: 8, top: 6, bottom: 8 }}
                          frame={{ maxWidth: "infinity" }}
                        >
                          <HStack
                            spacing={8}
                            alignment="center"
                            frame={{ maxWidth: "infinity" }}
                          >
                            <Button
                              buttonStyle="plain"
                              frame={{ width: 36, height: 36 }}
                              glassEffect={appGlass("circle")}
                              contentShape="circle"
                              action={() => {
                                withAnimation(() => {
                                  setShowCustomTagInput(false)
                                  setCustomTag("")
                                })
                              }}
                            >
                              <Image
                                systemName="tag.fill"
                                font="body"
                                foregroundStyle={customTagColor}
                              />
                            </Button>

                            <HStack
                              alignment="center"
                              padding={{ horizontal: 12, vertical: 6 }}
                              glassEffect={appGlass("capsule")}
                              frame={{ maxWidth: "infinity" }}
                            >
                              <TextField
                                key={`batch-custom-tag-${inputSeq}`}
                                title="自定义标签"
                                prompt="输入自定义标签名称…"
                                value={customTag}
                                onChanged={setCustomTag}
                                onSubmit={addCustomTag}
                                submitLabel="done"
                                textFieldStyle="plain"
                                autofocus={true}
                                frame={{ maxWidth: "infinity" }}
                              />
                            </HStack>

                            <Button
                              buttonStyle="plain"
                              frame={{ width: 36, height: 36 }}
                              glassEffect={
                                customTag.trim() && selectedTags.length < 10
                                  ? undefined
                                  : appGlass("circle")
                              }
                              contentShape="circle"
                              disabled={!customTag.trim() || selectedTags.length >= 10}
                              action={addCustomTag}
                            >
                              <ZStack frame={{ width: 36, height: 36 }} alignment="center">
                                {customTag.trim() && selectedTags.length < 10 ? (
                                  <Circle fill={customTagColor} frame={{ width: 36, height: 36 }} />
                                ) : null}
                                <Image
                                  systemName="plus"
                                  font="body"
                                  fontWeight="semibold"
                                  foregroundStyle={
                                    customTag.trim() && selectedTags.length < 10
                                      ? "white"
                                      : "tertiaryLabel"
                                  }
                                />
                              </ZStack>
                            </Button>
                          </HStack>
                        </VStack>
                      ),
                    },
                  }
                : undefined
            }
          >
            <VStack
              alignment="leading"
              spacing={12}
              padding={{ horizontal: 12, top: 8, bottom: showCustomTagInput ? 12 : 24 }}
              frame={{ maxWidth: "infinity" }}
            >
              {/* 私密收藏设置卡片 */}
              <HStack
                spacing={10}
                alignment="center"
                padding={{ horizontal: 12, vertical: 10 }}
                glassEffect={appGlass({ type: "rect", cornerRadius: 14 })}
                frame={{ maxWidth: "infinity" }}
              >
                <Image
                  systemName={restrict === "private" ? "lock.fill" : "lock.open"}
                  font="body"
                  foregroundStyle={restrict === "private" ? "systemOrange" : "secondaryLabel"}
                />
                <Toggle
                  title="私密收藏"
                  value={restrict === "private"}
                  onChanged={(val) => {
                    triggerHaptic("selection")
                    setRestrict(val ? "private" : "public")
                  }}
                />
              </HStack>

              {/* 标签处理方式（编辑收藏模式提供「追加 / 移除 / 覆盖 / 清除」） */}
              {props.mode === "edit" ? (
                <VStack
                  alignment="leading"
                  spacing={8}
                  padding={{ horizontal: 12, vertical: 10 }}
                  glassEffect={appGlass({ type: "rect", cornerRadius: 14 })}
                  frame={{ maxWidth: "infinity" }}
                >
                  <Text font="subheadline" fontWeight="semibold">
                    标签处理方式
                  </Text>
                  <Picker
                    title="标签处理方式"
                    pickerStyle="segmented"
                    value={tagMode}
                    onChanged={(val: string) => {
                      triggerHaptic("selection")
                      const nextMode = val as BatchBookmarkTagMode
                      setTagMode(nextMode)
                      if (nextMode === "clear") {
                        setShowCustomTagInput(false)
                        setCustomTag("")
                      }
                    }}
                  >
                    <Text tag="append">追加</Text>
                    <Text tag="remove">移除</Text>
                    <Text tag="replace">覆盖</Text>
                    <Text tag="clear">清除</Text>
                  </Picker>
                  <Text font="caption" foregroundStyle="secondaryLabel">
                    {tagMode === "append"
                      ? "在原有标签基础上追加所选标签"
                      : tagMode === "remove"
                        ? "从已选作品中移除所选标签"
                        : tagMode === "replace"
                          ? "用所选标签替换原有标签"
                          : `清除已选 ${props.selectedCount} 项作品的全部收藏标签`}
                  </Text>
                </VStack>
              ) : null}

              {/* 标签选择区（「清除」模式隐藏标签池，避免歧义） */}
              {tagMode !== "clear" ? (
                <VStack
                  alignment="leading"
                  spacing={10}
                  padding={{ horizontal: 12, vertical: 12 }}
                  glassEffect={appGlass({ type: "rect", cornerRadius: 14 })}
                  frame={{ maxWidth: "infinity" }}
                >
                  <HStack alignment="center" spacing={10} frame={{ maxWidth: "infinity" }}>
                    <Text font="subheadline" fontWeight="semibold">
                      {tagMode === "remove"
                        ? `移除标签（${selectedTags.length}/10）`
                        : `收藏标签（${selectedTags.length}/10）`}
                    </Text>
                    <Spacer />
                    {selectedTags.length > 0 ? (
                      <Button
                        buttonStyle="plain"
                        action={() => {
                          triggerHaptic("selection")
                          setSelectedTags([])
                        }}
                      >
                        <Text font="footnote" foregroundStyle="secondaryLabel">
                          清空已选
                        </Text>
                      </Button>
                    ) : null}
                    <Button
                      buttonStyle="plain"
                      disabled={selectedTags.length >= 10}
                      action={openCustomTagInput}
                    >
                      <HStack spacing={4} alignment="center">
                        <Image
                          systemName="plus.circle"
                          font="subheadline"
                          foregroundStyle={customTagColor}
                        />
                        <Text font="footnote" fontWeight="semibold" foregroundStyle={customTagColor}>
                          自定义
                        </Text>
                      </HStack>
                    </Button>
                  </HStack>

                  {availableTags.length === 0 ? (
                    <Text font="footnote" foregroundStyle="secondaryLabel">
                      暂无常用标签，可点击右上角「自定义」添加
                    </Text>
                  ) : (
                    <FlowLayout horizontalSpacing={6} verticalSpacing={6}>
                      {availableTags.map((tag) => (
                        <SelectableTagChip
                          key={tag.name}
                          name={tag.name}
                          translatedName={tag.translated_name}
                          selected={selectedTags.includes(tag.name)}
                          accentColor={tagMode === "remove" ? ("systemRed" as Color) : customTagColor}
                          onToggle={() => toggleTag(tag.name)}
                        />
                      ))}
                    </FlowLayout>
                  )}
                </VStack>
              ) : null}
            </VStack>
          </ScrollView>
        )}
      </VStack>
    </SheetScaffold>
  )
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function runWithThrottle<T>(
  items: ReadonlyArray<T>,
  worker: (item: T) => Promise<void>,
  onProgress?: (done: number, total: number) => void,
  concurrency = 1,
  delayMs = 300
): Promise<BatchOperationResult> {
  const totalCount = items.length
  if (totalCount === 0) {
    return { successCount: 0, failedCount: 0, totalCount: 0 }
  }
  let cursor = 0
  let doneCount = 0
  let successCount = 0
  let firstError: string | undefined

  async function nextWorker() {
    while (cursor < totalCount) {
      const idx = cursor++
      const item = items[idx]
      try {
        await worker(item)
        successCount += 1
      } catch (err: any) {
        const msg = err?.message ? String(err.message) : "请求失败"
        if (!firstError) firstError = msg
        console.log("[MultiSelect] batch item failed:", msg)
      }
      doneCount += 1
      onProgress?.(doneCount, totalCount)
      if (cursor < totalCount && delayMs > 0) {
        await sleep(delayMs)
      }
    }
  }

  const runners = Array.from(
    { length: Math.min(concurrency, totalCount) },
    () => nextWorker()
  )
  await Promise.all(runners)

  return {
    successCount,
    failedCount: totalCount - successCount,
    totalCount,
    firstError,
  }
}

/**
 * 批量新增或编辑收藏（插画·漫画 / 小说）
 * - 收藏页编辑（传入 webContext 且具备有效 Web Cookie）时：
 *   「追加标签 / 移除标签 / 切换公开·私密」优先走 Pixiv 网页批量接口（1~2 次请求完成整批）；
 * - 覆盖标签、清除标签、未命中 bookmarkId 的条目或无 Web Cookie 时自动回退 App API 串行兜底。
 */
export async function batchApplyBookmarks(params: {
  kind: "illustration" | "novel"
  ids: ReadonlyArray<number>
  restrict: "public" | "private"
  tags: string[]
  tagMode: BatchBookmarkTagMode
  webContext?: BatchWebBookmarkContext
  onProgress?: (done: number, total: number) => void
}): Promise<BatchOperationResult> {
  const { kind, ids, restrict, tags, tagMode, webContext, onProgress } = params
  const totalCount = ids.length
  if (totalCount === 0) {
    return { successCount: 0, failedCount: 0, totalCount: 0 }
  }

  const cleanTags = tags.map((t) => t.trim()).filter(Boolean).slice(0, 10)
  const restrictChanged = webContext ? restrict !== webContext.currentRestrict : false
  const hasWebCookie = Boolean(session.webCookie?.trim())
  const canUseWebBatch = Boolean(
    webContext &&
      hasWebCookie &&
      session.userID &&
      (tagMode === "append" ||
        tagMode === "remove" ||
        (tagMode === "replace" && cleanTags.length === 0 && restrictChanged))
  )

  let webSuccessCount = 0
  let fallbackIds: number[] = [...ids]
  let usedWebBatch = false

  if (canUseWebBatch && webContext && session.userID) {
    try {
      const idMap = await resolveWebBookmarkIds({
        userID: session.userID,
        kind,
        restrict: webContext.currentRestrict,
        tag: webContext.activeTag ?? null,
        targetIds: ids,
        indexHints: webContext.indexHints,
      })

      const matchedWorkIds: number[] = []
      const matchedBookmarkIds: string[] = []
      const unmatchedWorkIds: number[] = []

      for (const wid of ids) {
        const bid = idMap.get(wid)
        if (bid) {
          matchedWorkIds.push(wid)
          matchedBookmarkIds.push(bid)
        } else {
          unmatchedWorkIds.push(wid)
        }
      }

      if (matchedBookmarkIds.length > 0) {
        let webOk = true
        if (tagMode === "append" && cleanTags.length > 0) {
          webOk = await webAddBookmarkTags(kind, matchedBookmarkIds, cleanTags)
        } else if (tagMode === "remove" && cleanTags.length > 0) {
          webOk = await webRemoveBookmarkTags(kind, matchedBookmarkIds, cleanTags)
        }
        if (webOk && restrictChanged) {
          webOk = await webEditBookmarkRestrict(kind, matchedBookmarkIds, restrict)
        }

        if (webOk) {
          usedWebBatch = true
          webSuccessCount = matchedWorkIds.length
          fallbackIds = unmatchedWorkIds
          for (const wid of matchedWorkIds) {
            if (kind === "illustration") {
              notifyIllustBookmarkChanged(wid, true, restrict)
            } else {
              notifyNovelBookmarkChanged(wid, true, restrict)
              try {
                updateNovelHistoryBookmark(wid, true)
              } catch {}
            }
          }
          onProgress?.(webSuccessCount, totalCount)
        }
      }
    } catch (err: any) {
      console.log("[MultiSelect] Web batch apply failed, fallback to App API:", err?.status, err?.message ?? err)
      webSuccessCount = 0
      fallbackIds = [...ids]
      usedWebBatch = false
    }
  }

  if (fallbackIds.length === 0) {
    return {
      successCount: webSuccessCount,
      failedCount: totalCount - webSuccessCount,
      totalCount,
      usedWebBatch,
    }
  }

  const removeSet = new Set(cleanTags)
  const fallbackRes = await runWithThrottle(
    fallbackIds,
    async (id) => {
      let finalTags: string[] = []
      if (tagMode === "clear") {
        finalTags = []
      } else if (tagMode === "append") {
        try {
          const detail = await session.call((token) =>
            kind === "illustration"
              ? bookmarkDetail(id, token)
              : novelBookmarkDetail(id, token)
          )
          const existingTags = (detail.tags ?? [])
            .filter((t) => t.is_registered && t.name?.trim())
            .map((t) => t.name.trim())
          const merged = Array.from(new Set([...existingTags, ...cleanTags]))
          finalTags = merged.slice(0, 10)
        } catch {
          finalTags = cleanTags
        }
      } else if (tagMode === "remove") {
        const detail = await session.call((token) =>
          kind === "illustration"
            ? bookmarkDetail(id, token)
            : novelBookmarkDetail(id, token)
        )
        const existingTags = (detail.tags ?? [])
          .filter((t) => t.is_registered && t.name?.trim())
          .map((t) => t.name.trim())
        finalTags = existingTags.filter((t) => !removeSet.has(t)).slice(0, 10)
      } else {
        finalTags = cleanTags
      }

      await session.call((token) =>
        kind === "illustration"
          ? addBookmark(id, restrict, finalTags, token)
          : addNovelBookmark(id, restrict, token, finalTags)
      )

      if (kind === "novel") {
        try {
          updateNovelHistoryBookmark(id, true)
        } catch {}
      }
    },
    (done) => onProgress?.(webSuccessCount + done, totalCount)
  )

  const successCount = webSuccessCount + fallbackRes.successCount
  return {
    successCount,
    failedCount: totalCount - successCount,
    totalCount,
    firstError: fallbackRes.firstError,
    usedWebBatch,
  }
}

/**
 * 批量取消收藏（插画·漫画 / 小说）：优先走 Pixiv 网页批量删除接口，未命中或无 Cookie 自动回退 App API。
 */
export async function batchRemoveBookmarks(params: {
  kind: "illustration" | "novel"
  ids: ReadonlyArray<number>
  webContext?: BatchWebBookmarkContext
  onProgress?: (done: number, total: number) => void
}): Promise<BatchOperationResult> {
  const { kind, ids, webContext, onProgress } = params
  const totalCount = ids.length
  if (totalCount === 0) {
    return { successCount: 0, failedCount: 0, totalCount: 0 }
  }

  let webSuccessCount = 0
  let fallbackIds: number[] = [...ids]
  let usedWebBatch = false

  if (webContext && session.webCookie?.trim() && session.userID) {
    try {
      const idMap = await resolveWebBookmarkIds({
        userID: session.userID,
        kind,
        restrict: webContext.currentRestrict,
        tag: webContext.activeTag ?? null,
        targetIds: ids,
        indexHints: webContext.indexHints,
      })

      const matchedWorkIds: number[] = []
      const matchedBookmarkIds: string[] = []
      const unmatchedWorkIds: number[] = []

      for (const wid of ids) {
        const bid = idMap.get(wid)
        if (bid) {
          matchedWorkIds.push(wid)
          matchedBookmarkIds.push(bid)
        } else {
          unmatchedWorkIds.push(wid)
        }
      }

      if (matchedBookmarkIds.length > 0) {
        const webOk = await webRemoveBookmarks(kind, matchedBookmarkIds)
        if (webOk) {
          usedWebBatch = true
          webSuccessCount = matchedWorkIds.length
          fallbackIds = unmatchedWorkIds
          for (const wid of matchedWorkIds) {
            if (kind === "illustration") {
              notifyIllustBookmarkChanged(wid, false)
            } else {
              notifyNovelBookmarkChanged(wid, false)
              try {
                updateNovelHistoryBookmark(wid, false)
              } catch {}
            }
          }
          onProgress?.(webSuccessCount, totalCount)
        }
      }
    } catch (err: any) {
      console.log("[MultiSelect] Web batch remove failed, fallback to App API:", err?.status, err?.message ?? err)
      webSuccessCount = 0
      fallbackIds = [...ids]
      usedWebBatch = false
    }
  }

  if (fallbackIds.length === 0) {
    return {
      successCount: webSuccessCount,
      failedCount: totalCount - webSuccessCount,
      totalCount,
      usedWebBatch,
    }
  }

  const fallbackRes = await runWithThrottle(
    fallbackIds,
    async (id) => {
      await session.call((token) =>
        kind === "illustration"
          ? removeBookmark(id, token)
          : removeNovelBookmark(id, token)
      )
      if (kind === "novel") {
        try {
          updateNovelHistoryBookmark(id, false)
        } catch {}
      }
    },
    (done) => onProgress?.(webSuccessCount + done, totalCount)
  )

  const successCount = webSuccessCount + fallbackRes.successCount
  return {
    successCount,
    failedCount: totalCount - successCount,
    totalCount,
    firstError: fallbackRes.firstError,
    usedWebBatch,
  }
}

/**
 * 批量下载选中的插画 / 漫画 / 动图至相簿（统一接入 DownloadTaskManager 后台保活与灵动岛进度）
 */
export async function batchDownloadIllusts(
  illusts: ReadonlyArray<PixivIllustration>,
  sourceLabel: string
): Promise<{ successCount: number; totalCount: number }> {
  const list = [...illusts]
  if (list.length === 0) return { successCount: 0, totalCount: 0 }
  const taskId = `batch_illust_album_${Date.now()}`

  return new Promise<{ successCount: number; totalCount: number }>((resolve, reject) => {
    void DownloadTaskManager.submitTask({
      taskId,
      type: "illust_album",
      title: `批量下载作品 (${list.length})`,
      subtitle: sourceLabel,
      total: list.length,
      categoryIcon: "photo.stack.fill",
      runner: async (token, task, manifest, saveManifest) => {
        let successCount = manifest.completedIndices.length
        const totalCount = list.length

        for (let i = 0; i < totalCount; i++) {
          await token.checkOrWait()
          if (manifest.completedIndices.includes(i)) continue

          const item = list[i]
          const isUgoira = item.type === "ugoira"
          const statusMsg = isUgoira
            ? `正在导出动图 (${i + 1}/${totalCount}): ${item.title}`
            : `正在保存作品 (${i + 1}/${totalCount}): ${item.title}`
          task.updateProgress({ current: i + 1, total: totalCount, statusText: statusMsg })

          try {
            let ok = false
            if (isUgoira) {
              const res = await exportUgoiraToAlbum(item, undefined, undefined, token)
              ok = Boolean(res?.success)
            } else {
              ok = await downloadIllustToAlbum(item, undefined, undefined, token)
            }
            if (ok) {
              successCount += 1
              manifest.completedIndices.push(i)
              saveManifest()
            }
          } catch (e: any) {
            if (e?.name === "TaskAbortError" || token.isCancelled) {
              throw e
            }
            console.log(`batchDownloadIllusts failed for ${item.id}:`, e?.message ?? e)
          }
          await yieldToMainThread()
        }

        if (totalCount > 0 && successCount === 0) {
          const err = new Error(`全部 ${totalCount} 部作品均下载失败，请检查网络或相册权限`)
          reject(err)
          throw err
        }

        const albumName = loadSettings().downloadPhotoAlbumName || "Pix-Scripting"
        const failedCount = totalCount - successCount
        const summary =
          failedCount > 0
            ? `已保存 ${successCount}/${totalCount} 部作品至相簿「${albumName}」（${failedCount} 部失败）。`
            : `已将全部 ${totalCount} 部作品保存至相簿「${albumName}」。`
        resolve({ successCount, totalCount })
        return { summary }
      },
    }).catch(reject)
  })
}

/**
 * 批量导出选中的小说为 EPUB（统一接入 DownloadTaskManager 后台保活与灵动岛进度）
 */
export async function batchDownloadNovels(
  novels: ReadonlyArray<PixivNovel>,
  sourceLabel: string
): Promise<{ successCount: number; totalCount: number }> {
  const list = [...novels]
  if (list.length === 0) return { successCount: 0, totalCount: 0 }
  const taskId = `batch_novel_epub_${Date.now()}`

  return new Promise<{ successCount: number; totalCount: number }>((resolve, reject) => {
    void DownloadTaskManager.submitTask({
      taskId,
      type: "novel_epub",
      title: `批量导出小说 (${list.length})`,
      subtitle: sourceLabel,
      total: list.length,
      categoryIcon: "book.fill",
      runner: async (token, task, manifest, saveManifest) => {
        let successCount = manifest.completedIndices.length
        const totalCount = list.length

        for (let i = 0; i < totalCount; i++) {
          await token.checkOrWait()
          if (manifest.completedIndices.includes(i)) continue

          const novel = list[i]
          const statusMsg = `正在导出小说 (${i + 1}/${totalCount}): ${novel.title}`
          task.updateProgress({ current: i + 1, total: totalCount, statusText: statusMsg })

          try {
            const viewer = await session.call((tok) => novelViewerData(novel.id, tok))
            if (viewer && viewer.text) {
              const imagesMap: Record<string, string> = {}
              if (viewer.textEmbeddedImages) {
                Object.entries(viewer.textEmbeddedImages).forEach(([key, imgObj]) => {
                  const url =
                    imgObj?.urls?.original ||
                    imgObj?.urls?.["1200x1200"] ||
                    imgObj?.urls?.["480mw"] ||
                    (imgObj as any)?.urls?.large ||
                    (imgObj as any)?.urls?.medium ||
                    (imgObj as any)?.url
                  if (url) {
                    imagesMap[key] = url
                    if (imgObj.novelImageId && imgObj.novelImageId !== key) {
                      imagesMap[imgObj.novelImageId] = url
                    }
                  }
                })
              }
              const cover =
                viewer.coverUrl ||
                novel.image_urls?.large ||
                novel.image_urls?.medium ||
                undefined
              const isR18 =
                (novel.x_restrict ?? 0) > 0 ||
                novel.tags?.some((t) => /r-?18/i.test(t.name))
              const rawSeries = novel.series ?? (novel as any)?.novel_series
              const rawSeriesObj = Array.isArray(rawSeries) ? rawSeries[0] : rawSeries

              const filePath = await exportNovelToEpub({
                id: novel.id,
                title: novel.title,
                author: novel.user?.name || "Unknown",
                authorId: novel.user?.id,
                seriesTitle: rawSeriesObj?.title ?? undefined,
                description: novel.caption,
                tags: novel.tags?.map((t) => t.name),
                createdDate: novel.create_date,
                isR18,
                coverUrl: cover,
                chapters: [
                  {
                    id: novel.id,
                    title: novel.title,
                    text: viewer.text,
                    images: imagesMap,
                    caption: novel.caption,
                  },
                ],
              })
              if (filePath) {
                successCount += 1
                manifest.completedIndices.push(i)
                saveManifest()
              }
            }
          } catch (e: any) {
            if (e?.name === "TaskAbortError" || token.isCancelled) {
              throw e
            }
            console.log(`batchDownloadNovels failed for ${novel.id}:`, e?.message ?? e)
          }
          await yieldToMainThread()
        }

        if (successCount > 0) {
          notifyDownloadFilesChanged()
        }

        if (totalCount > 0 && successCount === 0) {
          const err = new Error(`全部 ${totalCount} 部小说均导出失败，请检查网络后重试`)
          reject(err)
          throw err
        }

        const failedCount = totalCount - successCount
        const summary =
          failedCount > 0
            ? `已导出 ${successCount}/${totalCount} 部小说 EPUB（${failedCount} 部失败）。`
            : `已将全部 ${totalCount} 部小说导出为 EPUB，可在下载管理中查看。`
        resolve({ successCount, totalCount })
        return { summary }
      },
    }).catch(reject)
  })
}
