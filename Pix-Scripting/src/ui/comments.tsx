import {
  Button,
  Circle,
  FlowLayout,
  HStack,
  Image,
  LazyVGrid,
  LazyVStack,
  Menu,
  NavigationLink,
  NavigationStack,
  Picker,
  ScrollView,
  Spacer,
  Text,
  TextField,
  useCallback,
  useEffect,
  useRef,
  useState,
  VStack,
  ZStack,
  type Color,
} from "scripting"
import { appGlass, appThemeColor } from "./components/glass"
import { sheetDetents, sheetTopBar } from "./components/pageChrome"
import { SheetScaffold } from "./components/SheetScaffold"
import {
  comments,
  nextComments,
  postComment,
  novelComments,
  postNovelComment,
  commentReplies,
  novelCommentReplies,
} from "../api/pixiv"
import { session } from "../api/session"
import { triggerHaptic } from "../platform/haptics"
import { getPreferredColorScheme, loadSettings } from "../store/settings"
import { requestPixivRoute } from "../store/routeNavigation"
import { dedupeByID, mergeUniqueByID } from "./Hooks"
import type { PixivComment } from "../types"
import {
  AvatarImage,
  CachedImage,
  EmptyView,
  ErrorView,
  formatDate,
  LinkedDescription,
  LoadingView,
  LoadMoreTrigger,
} from "./components"
import {
  PIXIV_EMOJIS,
  PIXIV_STAMP_CATEGORIES,
  ALL_PIXIV_STAMPS,
  tokenizeCommentText,
  hasPixivEmoji,
  tokenizeCommentLine,
  splitTextIntoSafeChunks,
  CommentMixedToken,
  PixivStampItem,
} from "./PixivEmotes"
import { formatNumber, presentExternalURL } from "./components/formatUtils"

interface ReplyState {
  items: PixivComment[]
  nextURL: string | null
  loading: boolean
  loadingMore: boolean
  error: string | null
  expanded: boolean
}

export function CommentsSheet(props: {
  illustID?: number
  novelID?: number
  totalComments?: number
  onClose?: () => void
  onCommentAdded?: () => void
}) {
  const { illustID, novelID, onCommentAdded } = props
  const [commentCount, setCommentCount] = useState<number | null>(
    props.totalComments ?? null
  )

  useEffect(() => {
    if (props.totalComments != null) {
      setCommentCount(props.totalComments)
    }
  }, [props.totalComments])

  const [items, setItems] = useState<PixivComment[]>([])
  const [nextURL, setNextURL] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [postError, setPostError] = useState<string | null>(null)
  const [posting, setPosting] = useState(false)

  // 回复目标（记录实际被回复的 ID 与所属顶层根评论 rootID）
  const [replyTarget, setReplyTarget] = useState<{
    id: number
    name: string
    seq: number
    rootID: number
  } | null>(null)

  // 子回复状态管理 (commentID -> ReplyState)
  const [replyStates, setReplyStates] = useState<Record<number, ReplyState>>({})

  // 竞态防护 + loadMore in-flight 守卫
  const seqRef = useRef(0)
  const loadingMoreRef = useRef(false)

  const load = useCallback(async () => {
    const seq = ++seqRef.current
    setLoading(true)
    setError(null)
    setLoadMoreError(null)
    try {
      const page = await session.call((token) =>
        novelID != null ? novelComments(novelID, token) : comments(illustID ?? 0, token)
      )
      if (seq !== seqRef.current) return
      setItems(dedupeByID(page.items))
      setNextURL(page.nextURL)
    } catch (err: any) {
      if (seq === seqRef.current) setError(err?.message ?? "加载失败")
    } finally {
      if (seq === seqRef.current) setLoading(false)
    }
  }, [illustID, novelID])

  useEffect(() => {
    load()
  }, [load])

  const refreshRepliesFor = useCallback(async (commentID: number) => {
    try {
      const page = await session.call((token) =>
        novelID != null
          ? novelCommentReplies(commentID, token)
          : commentReplies(commentID, token)
      )
      setReplyStates((prev) => ({
        ...prev,
        [commentID]: {
          items: dedupeByID(page.items),
          nextURL: page.nextURL,
          loading: false,
          loadingMore: false,
          error: null,
          expanded: true,
        },
      }))
    } catch {
      // 静默
    }
  }, [novelID])

  const sendText = useCallback(async (content: string): Promise<boolean> => {
    if (!content.trim() || posting) return false
    setPosting(true)
    setPostError(null)
    const parentID = replyTarget?.id ?? null
    const targetRootID = replyTarget?.rootID ?? parentID
    try {
      if (novelID != null) {
        await session.call((token) => postNovelComment(novelID, content, parentID, token))
      } else {
        await session.call((token) => postComment(illustID ?? 0, content, parentID, token))
      }
      setReplyTarget(null)
      if (targetRootID != null) {
        await refreshRepliesFor(targetRootID)
      }
      await load()
      setCommentCount((prev) => (prev != null ? prev + 1 : 1))
      onCommentAdded?.()
      return true
    } catch (err: any) {
      setPostError(err?.message ?? "发表失败，请稍后重试")
      return false
    } finally {
      setPosting(false)
    }
  }, [illustID, novelID, posting, refreshRepliesFor, replyTarget, load, onCommentAdded])

  const sendStamp = useCallback(async (stampID: number): Promise<boolean> => {
    if (posting) return false
    setPosting(true)
    setPostError(null)
    const parentID = replyTarget?.id ?? null
    const targetRootID = replyTarget?.rootID ?? parentID
    try {
      if (novelID != null) {
        await session.call((token) => postNovelComment(novelID, "", parentID, token, stampID))
      } else {
        await session.call((token) => postComment(illustID ?? 0, "", parentID, token, stampID))
      }
      setReplyTarget(null)
      if (targetRootID != null) {
        await refreshRepliesFor(targetRootID)
      }
      await load()
      setCommentCount((prev) => (prev != null ? prev + 1 : 1))
      onCommentAdded?.()
      return true
    } catch (err: any) {
      setPostError(err?.message ?? "发送贴图失败，请稍后重试")
      return false
    } finally {
      setPosting(false)
    }
  }, [illustID, novelID, posting, refreshRepliesFor, replyTarget, load, onCommentAdded])

  const loadMore = useCallback(async () => {
    const url = nextURL
    if (!url || loadingMoreRef.current) return
    loadingMoreRef.current = true
    setLoadingMore(true)
    setLoadMoreError(null)
    const seq = seqRef.current
    try {
      const page = await session.call((token) => nextComments(url, token))
      if (seq !== seqRef.current) return
      setItems((prev) => mergeUniqueByID(prev, page.items))
      setNextURL(page.nextURL)
    } catch (err: any) {
      if (seq === seqRef.current) {
        setLoadMoreError(err?.message ?? "加载失败，请重试")
      }
    } finally {
      loadingMoreRef.current = false
      setLoadingMore(false)
    }
  }, [nextURL])

  const toggleReplies = useCallback(async (commentID: number) => {
    const current = replyStates[commentID]
    if (current?.expanded) {
      setReplyStates((prev) => ({
        ...prev,
        [commentID]: { ...prev[commentID], expanded: false },
      }))
      return
    }

    if (current?.items && current.items.length > 0) {
      setReplyStates((prev) => ({
        ...prev,
        [commentID]: { ...prev[commentID], expanded: true },
      }))
      return
    }

    // 首次加载子回复
    setReplyStates((prev) => ({
      ...prev,
      [commentID]: {
        items: [],
        nextURL: null,
        loading: true,
        loadingMore: false,
        error: null,
        expanded: true,
      },
    }))

    try {
      const page = await session.call((token) =>
        novelID != null
          ? novelCommentReplies(commentID, token)
          : commentReplies(commentID, token)
      )
      setReplyStates((prev) => ({
        ...prev,
        [commentID]: {
          items: dedupeByID(page.items),
          nextURL: page.nextURL,
          loading: false,
          loadingMore: false,
          error: null,
          expanded: true,
        },
      }))
    } catch (err: any) {
      setReplyStates((prev) => ({
        ...prev,
        [commentID]: {
          items: [],
          nextURL: null,
          loading: false,
          loadingMore: false,
          error: err?.message ?? "加载回复失败",
          expanded: true,
        },
      }))
    }
  }, [novelID, replyStates])

  const retryReplies = useCallback(async (commentID: number) => {
    setReplyStates((prev) => ({
      ...prev,
      [commentID]: {
        items: prev[commentID]?.items ?? [],
        nextURL: null,
        loading: true,
        loadingMore: false,
        error: null,
        expanded: true,
      },
    }))

    try {
      const page = await session.call((token) =>
        novelID != null
          ? novelCommentReplies(commentID, token)
          : commentReplies(commentID, token)
      )
      setReplyStates((prev) => ({
        ...prev,
        [commentID]: {
          items: dedupeByID(page.items),
          nextURL: page.nextURL,
          loading: false,
          loadingMore: false,
          error: null,
          expanded: true,
        },
      }))
    } catch (err: any) {
      setReplyStates((prev) => ({
        ...prev,
        [commentID]: {
          items: prev[commentID]?.items ?? [],
          nextURL: null,
          loading: false,
          loadingMore: false,
          error: err?.message ?? "加载回复失败",
          expanded: true,
        },
      }))
    }
  }, [novelID])

  const loadMoreReplies = useCallback(async (commentID: number) => {
    const state = replyStates[commentID]
    if (!state || !state.nextURL || state.loadingMore) return

    setReplyStates((prev) => ({
      ...prev,
      [commentID]: { ...prev[commentID], loadingMore: true },
    }))

    try {
      const page = await session.call((token) => nextComments(state.nextURL!, token))
      setReplyStates((prev) => ({
        ...prev,
        [commentID]: {
          ...prev[commentID],
          items: mergeUniqueByID(prev[commentID].items, page.items),
          nextURL: page.nextURL,
          loadingMore: false,
        },
      }))
    } catch {
      setReplyStates((prev) => ({
        ...prev,
        [commentID]: { ...prev[commentID], loadingMore: false },
      }))
    }
  }, [replyStates])

  const handleOpenUser = useCallback(
    (userID: number) => {
      if (!userID) return
      props.onClose?.()
      setTimeout(() => {
        requestPixivRoute(`user:${userID}`)
      }, 260)
    },
    [props.onClose]
  )

  const handleReply = useCallback((comment: PixivComment, rootID?: number) => {
    setReplyTarget({
      id: comment.id,
      name: comment.user.name,
      seq: Date.now(),
      rootID: rootID ?? comment.id,
    })
  }, [])

  const formatTitleCount = (count: number | null): string => {
    if (count == null || count <= 0) return ""
    if (count >= 10000) return ` (${formatNumber(count)})`
    return ` (${count})`
  }
  const titleText = `评论${formatTitleCount(commentCount)}`
  const settings = loadSettings()
  const customTint =
    settings.glassCustomTintEnabled && settings.glassTintColor
      ? (settings.glassTintColor as Color)
      : undefined
  const themeColor = appThemeColor("systemBlue") as Color

  return (
    <SheetScaffold tint={customTint}>
      <VStack
        alignment="leading"
        spacing={0}
        frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
        {...sheetTopBar()}
        navigationTitle={titleText}
        navigationBarTitleDisplayMode="inline"
        toolbar={{
          topBarLeading: props.onClose ? (
            <Button
              title="关闭"
              systemImage="xmark"
              action={() => {
                triggerHaptic("light")
                props.onClose!()
              }}
            />
          ) : undefined,
          principal: (
            <Text font="headline" fontWeight="bold">
              {titleText}
            </Text>
          ),
        }}
      >

        {postError ? (
          <Text
            font="footnote"
            foregroundStyle="systemRed"
            padding={{ horizontal: 8, bottom: 6 }}
          >
            {postError}
          </Text>
        ) : null}

        {/* 评论列表区：通过 safeAreaInset 将输入底栏精准吸底并贴合键盘 */}
        <ScrollView
          frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
          refreshable={load}
          presentationContentInteraction="scrolls"
          safeAreaInset={{
            bottom: {
              content: (
                <CommentInputBar
                  replyTarget={replyTarget}
                  onCancelReply={() => setReplyTarget(null)}
                  onSendText={sendText}
                  onSendStamp={sendStamp}
                  posting={posting}
                />
              ),
            },
          }}
        >
          {loading ? (
            <LoadingView />
          ) : error && items.length === 0 ? (
            <ErrorView message={error} onRetry={load} />
          ) : items.length === 0 ? (
            <EmptyView text="还没有评论，快来抢沙发吧" systemImage="bubble.left" />
          ) : (
            <LazyVStack
              alignment="leading"
              spacing={8}
              padding={{ horizontal: 8, bottom: 8 }}
              frame={{ maxWidth: "infinity" }}
            >
              {items.map((comment) => (
                <CommentCard
                  key={comment.id}
                  comment={comment}
                  onReply={handleReply}
                  onOpenUser={handleOpenUser}
                  replyState={replyStates[comment.id]}
                  onToggleReplies={() => toggleReplies(comment.id)}
                  onRetryReplies={() => retryReplies(comment.id)}
                  onLoadMoreReplies={() => loadMoreReplies(comment.id)}
                />
              ))}
              <LoadMoreTrigger
                anchor={items[items.length - 1].id}
                onLoadMore={loadMore}
                hasMore={nextURL != null}
                isLoading={loadingMore}
                loadMoreError={loadMoreError}
                onRetry={loadMore}
                bottomInset={0}
              />
            </LazyVStack>
          )}
        </ScrollView>
      </VStack>
    </SheetScaffold>
  )
}

function CommentInputBar(props: {
  replyTarget: { id: number; name: string; seq: number; rootID: number } | null
  onCancelReply: () => void
  onSendText: (content: string) => Promise<boolean>
  onSendStamp: (stampID: number) => Promise<boolean>
  posting: boolean
}) {
  const { replyTarget, onCancelReply, onSendText, onSendStamp, posting } = props
  const [text, setText] = useState("")
  const [showEmotePanel, setShowEmotePanel] = useState(false)
  const [emoteTab, setEmoteTab] = useState<string>("emoji")
  const [stampCategoryKey, setStampCategoryKey] = useState<string>("all")
  const themeColor = appThemeColor("systemBlue")

  // 当外部回复目标切换时，收起表情面板
  useEffect(() => {
    if (replyTarget) {
      setShowEmotePanel(false)
    }
  }, [replyTarget])

  const handleSendText = async () => {
    const content = text.trim()
    if (!content || posting) return
    triggerHaptic("selection")
    const success = await onSendText(content)
    if (success) {
      setText("")
      setShowEmotePanel(false)
    }
  }

  const handleSendStamp = async (stampID: number) => {
    if (posting) return
    triggerHaptic("selection")
    setShowEmotePanel(false)
    await onSendStamp(stampID)
  }

  return (
    <VStack
      spacing={6}
      padding={{ horizontal: 8, top: 6, bottom: 8 }}
      frame={{ maxWidth: "infinity" }}
    >
      {/* 回复对象指示条 */}
      {replyTarget ? (
        <HStack
          spacing={6}
          alignment="center"
          padding={{ horizontal: 12, vertical: 6 }}
          glassEffect={appGlass("capsule")}
          frame={{ maxWidth: "infinity", alignment: "leading" }}
        >
          <Image
            systemName="arrowshape.turn.up.left.fill"
            font="caption"
            foregroundStyle={themeColor}
          />
          <Text
            font="caption"
            foregroundStyle="secondaryLabel"
            frame={{ alignment: "leading" }}
          >
            回复 @{replyTarget.name}
          </Text>
          <Spacer />
          <Button
            title="取消回复"
            systemImage="xmark.circle.fill"
            tint="secondaryLabel"
            action={onCancelReply}
          />
        </HStack>
      ) : null}

      {/* 文本输入与表情切换底栏 */}
      <HStack
        spacing={8}
        alignment="center"
        frame={{ maxWidth: "infinity" }}
      >
        <Button
          buttonStyle="plain"
          frame={{ width: 42, height: 42 }}
          glassEffect={appGlass("circle")}
          contentShape="circle"
          action={() => {
            triggerHaptic("selection")
            setShowEmotePanel((prev) => !prev)
          }}
          popover={{
            isPresented: showEmotePanel,
            onChanged: setShowEmotePanel,
            arrowEdge: "bottom",
            presentationCompactAdaptation: "popover",
            content: (
              <EmotePickerPanel
                tab={emoteTab}
                onTabChanged={setEmoteTab}
                categoryKey={stampCategoryKey}
                onCategoryChanged={setStampCategoryKey}
                onSelectEmoji={(emojiCode) => setText((prev) => prev + emojiCode)}
                onSelectStamp={handleSendStamp}
                disabled={posting}
              />
            ),
          }}
        >
          <Image
            systemName="face.smiling"
            font="title3"
            foregroundStyle={themeColor}
          />
        </Button>
        <HStack
          alignment="center"
          padding={{ horizontal: 14, vertical: 8 }}
          glassEffect={appGlass("capsule")}
          frame={{ maxWidth: "infinity", minHeight: 42 }}
        >
          <TextField
            key={replyTarget ? `reply-${replyTarget.seq}` : "comment-default"}
            title="评论"
            value={text}
            onChanged={setText}
            onSubmit={handleSendText}
            prompt={replyTarget ? `回复 @${replyTarget.name}…` : "写下你的评论…"}
            submitLabel="send"
            textFieldStyle="plain"
            autofocus={replyTarget != null}
            frame={{ maxWidth: "infinity" }}
          />
        </HStack>
        <Button
          buttonStyle="plain"
          frame={{ width: 42, height: 42 }}
          glassEffect={!posting && text.trim() ? undefined : appGlass("circle")}
          contentShape="circle"
          disabled={posting || !text.trim()}
          action={handleSendText}
        >
          <ZStack frame={{ width: 42, height: 42 }} alignment="center">
            {!posting && text.trim() ? (
              <Circle fill={themeColor} frame={{ width: 42, height: 42 }} />
            ) : null}
            <Image
              systemName="arrow.up"
              font="title3"
              fontWeight="semibold"
              foregroundStyle={!posting && text.trim() ? "white" : "tertiaryLabel"}
            />
          </ZStack>
        </Button>
      </HStack>
    </VStack>
  )
}

function CommentCard(props: {
  comment: PixivComment
  onReply: (c: PixivComment, rootID?: number) => void
  onOpenUser: (userID: number) => void
  replyState?: ReplyState
  onToggleReplies: () => void
  onRetryReplies: () => void
  onLoadMoreReplies: () => void
}) {
  const {
    comment,
    onReply,
    onOpenUser,
    replyState,
    onToggleReplies,
    onRetryReplies,
    onLoadMoreReplies,
  } = props
  const avatarUrl = comment.user.profile_image_urls?.medium ?? null
  const hasReplies = comment.has_replies || (comment.reply_count ?? 0) > 0
  const themeColor = appThemeColor("systemBlue") as Color

  return (
    <VStack
      alignment="leading"
      spacing={6}
      padding={10}
      glassEffect={appGlass({ type: "rect", cornerRadius: 12 })}
      frame={{ maxWidth: "infinity" }}
    >
      <HStack
        spacing={10}
        alignment="top"
        frame={{ maxWidth: "infinity", alignment: "leading" }}
      >
        <Button buttonStyle="plain" action={() => onOpenUser(comment.user.id)}>
          <AvatarImage url={avatarUrl} size={30} />
        </Button>
        <VStack
          alignment="leading"
          spacing={4}
          frame={{ maxWidth: "infinity", alignment: "leading" }}
        >
          {/* 用户名与发布时间 */}
          <HStack
            spacing={8}
            alignment="center"
            frame={{ maxWidth: "infinity", alignment: "leading" }}
          >
            <Button buttonStyle="plain" action={() => onOpenUser(comment.user.id)}>
              <Text font="caption" fontWeight="semibold">
                {comment.user.name}
              </Text>
            </Button>
            <Text font="caption2" foregroundStyle="secondaryLabel">
              {formatDate(comment.date)}
            </Text>
            <Spacer />
            <Button
              title="回复"
              systemImage="arrowshape.turn.up.left"
              font="caption2"
              tint={themeColor}
              action={() => onReply(comment)}
            />
          </HStack>

          {/* 回复谁 */}
          {comment.parent_comment?.user ? (
            <Button
              buttonStyle="plain"
              action={() => onOpenUser(comment.parent_comment!.user.id)}
            >
              <Text
                font="caption2"
                foregroundStyle="secondaryLabel"
                frame={{ maxWidth: "infinity", alignment: "leading" }}
              >
                回复 @{comment.parent_comment.user.name}
              </Text>
            </Button>
          ) : null}

          {/* 评论内容（富文本 Emoji 或 Stamp） */}
          <CommentBody comment={comment} />

          {/* 子回复展开按钮及列表 */}
          {hasReplies ? (
            <VStack
              alignment="leading"
              spacing={6}
              padding={{ top: 4 }}
              frame={{ maxWidth: "infinity", alignment: "leading" }}
            >
              <Button action={onToggleReplies}>
                <HStack spacing={4} alignment="center">
                  <Text font="caption2" foregroundStyle={themeColor}>
                    {replyState?.expanded ? "收起回复" : "查看回复"}
                    {comment.reply_count ? ` (${comment.reply_count})` : ""}
                  </Text>
                  <Image
                    systemName={replyState?.expanded ? "chevron.up" : "chevron.down"}
                    font="caption2"
                    foregroundStyle={themeColor}
                  />
                </HStack>
              </Button>

              {replyState?.expanded ? (
                <VStack
                  alignment="leading"
                  spacing={6}
                  padding={{ leading: 10 }}
                  frame={{ maxWidth: "infinity", alignment: "leading" }}
                >
                  {replyState.loading ? (
                    <LoadingView />
                  ) : replyState.error ? (
                    <ErrorView
                      message={replyState.error}
                      onRetry={onRetryReplies}
                    />
                  ) : (
                    replyState.items.map((sub) => (
                      <SubCommentRow
                        key={sub.id}
                        comment={sub}
                        onReply={(c) => onReply(c, comment.id)}
                        onOpenUser={onOpenUser}
                      />
                    ))
                  )}

                  {replyState.nextURL ? (
                    <Button
                      title={replyState.loadingMore ? "加载中…" : "加载更多回复"}
                      font="caption2"
                      tint={themeColor}
                      disabled={replyState.loadingMore}
                      action={onLoadMoreReplies}
                    />
                  ) : null}
                </VStack>
              ) : null}
            </VStack>
          ) : null}
        </VStack>
      </HStack>
    </VStack>
  )
}

function SubCommentRow(props: {
  comment: PixivComment
  onReply: (c: PixivComment) => void
  onOpenUser: (userID: number) => void
}) {
  const { comment, onReply, onOpenUser } = props
  const avatarUrl = comment.user.profile_image_urls?.medium ?? null
  const themeColor = appThemeColor("systemBlue") as Color

  return (
    <VStack
      alignment="leading"
      spacing={4}
      padding={8}
      glassEffect={appGlass({ type: "rect", cornerRadius: 8 })}
      frame={{ maxWidth: "infinity", alignment: "leading" }}
    >
      <HStack
        spacing={8}
        alignment="top"
        frame={{ maxWidth: "infinity", alignment: "leading" }}
      >
        <Button buttonStyle="plain" action={() => onOpenUser(comment.user.id)}>
          <AvatarImage url={avatarUrl} size={22} />
        </Button>
        <VStack
          alignment="leading"
          spacing={3}
          frame={{ maxWidth: "infinity", alignment: "leading" }}
        >
          <HStack
            spacing={6}
            alignment="center"
            frame={{ maxWidth: "infinity", alignment: "leading" }}
          >
            <Button buttonStyle="plain" action={() => onOpenUser(comment.user.id)}>
              <Text font="caption2" fontWeight="semibold">
                {comment.user.name}
              </Text>
            </Button>
            <Text font="caption2" foregroundStyle="secondaryLabel">
              {formatDate(comment.date)}
            </Text>
            <Spacer />
            <Button
              title="回复"
              systemImage="arrowshape.turn.up.left"
              font="caption2"
              tint={themeColor}
              action={() => onReply(comment)}
            />
          </HStack>

          {comment.parent_comment?.user ? (
            <Button
              buttonStyle="plain"
              action={() => onOpenUser(comment.parent_comment!.user.id)}
            >
              <Text
                font="caption2"
                foregroundStyle="secondaryLabel"
                frame={{ maxWidth: "infinity", alignment: "leading" }}
              >
                回复 @{comment.parent_comment.user.name}
              </Text>
            </Button>
          ) : null}

          <CommentBody comment={comment} />
        </VStack>
      </HStack>
    </VStack>
  )
}

type CommentRenderItem =
  | { kind: "emoji"; key: string; url: string }
  | { kind: "link"; key: string; text: string; target: string | null }
  | { kind: "text"; key: string; text: string }

function flattenCommentTokens(tokens: CommentMixedToken[]): CommentRenderItem[] {
  const items: CommentRenderItem[] = []
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]
    if (tok.type === "emoji") {
      items.push({ kind: "emoji", key: `em_${i}`, url: tok.url })
    } else if (tok.type === "link") {
      if (tok.label.length <= 16) {
        items.push({
          kind: "link",
          key: `lk_${i}`,
          text: tok.label,
          target: tok.target,
        })
      } else {
        const chunks = splitTextIntoSafeChunks(tok.label, 12)
        for (let j = 0; j < chunks.length; j++) {
          items.push({
            kind: "link",
            key: `lk_${i}_${j}`,
            text: chunks[j],
            target: tok.target,
          })
        }
      }
    } else {
      const chunks = splitTextIntoSafeChunks(tok.text, 8)
      for (let j = 0; j < chunks.length; j++) {
        items.push({
          kind: "text",
          key: `tx_${i}_${j}`,
          text: chunks[j],
        })
      }
    }
  }
  return items
}

function CommentFlowLine(props: { line: string }) {
  const { line } = props
  const tokens = tokenizeCommentLine(line)
  const items = flattenCommentTokens(tokens)

  return (
    <FlowLayout horizontalSpacing={0} verticalSpacing={3}>
      {items.map((item) => {
        if (item.kind === "emoji") {
          return (
            <CachedImage
              key={item.key}
              url={item.url}
              frame={{ width: 18, height: 18 }}
              cornerRadius={0}
              aspectRatioValue={1}
              contentMode="fit"
              padding={{ horizontal: 1 }}
            />
          )
        }
        if (item.kind === "link") {
          const handleTap = () => {
            if (!item.target) return
            if (item.target.startsWith("http")) {
              void presentExternalURL(item.target)
            } else {
              requestPixivRoute(item.target)
            }
          }
          return (
            <Button key={item.key} buttonStyle="plain" action={handleTap}>
              <Text
                font="footnote"
                foregroundStyle="systemBlue"
                underline="systemBlue"
              >
                {item.text}
              </Text>
            </Button>
          )
        }
        return (
          <Text key={item.key} font="footnote" textSelection={true}>
            {item.text}
          </Text>
        )
      })}
    </FlowLayout>
  )
}

function CommentBody(props: { comment: PixivComment }) {
  const { comment } = props

  if (comment.stamp?.stamp_url) {
    return (
      <CachedImage
        url={comment.stamp.stamp_url}
        frame={{ width: 88, height: 88 }}
        cornerRadius={8}
        aspectRatioValue={1}
        contentMode="fit"
      />
    )
  }

  const rawComment = comment.comment ?? ""
  if (!rawComment.trim()) {
    return null
  }

  const containsEmoji = hasPixivEmoji(rawComment)

  // 1. 无表情评论：100% 走 LinkedDescription，享有系统级 StyledText 排版、划选复制与全量 8 大类链接识别与跳转
  if (!containsEmoji) {
    return (
      <LinkedDescription
        html={rawComment}
        font="footnote"
        lineSpacing={2}
      />
    )
  }

  // 2. 带表情评论：按行拆分，无表情行直接走 LinkedDescription，含表情行走防超宽细粒度 FlowLayout
  const lines = rawComment.replace(/\r\n|\r/g, "\n").split("\n")

  return (
    <VStack
      alignment="leading"
      spacing={4}
      frame={{ maxWidth: "infinity", alignment: "leading" }}
      textSelection={true}
    >
      {lines.map((line, lineIdx) => {
        if (!line.trim()) {
          return <Spacer key={lineIdx} frame={{ height: 4 }} />
        }

        const lineHasEmoji = hasPixivEmoji(line)
        if (!lineHasEmoji) {
          return (
            <LinkedDescription
              key={lineIdx}
              html={line}
              font="footnote"
              lineSpacing={2}
            />
          )
        }

        return <CommentFlowLine key={lineIdx} line={line} />
      })}
    </VStack>
  )
}

function EmotePickerPanel(props: {
  tab: string
  onTabChanged: (tab: string) => void
  categoryKey: string
  onCategoryChanged: (cat: string) => void
  onSelectEmoji: (code: string) => void
  onSelectStamp: (stampID: number) => void
  disabled?: boolean
}) {
  const {
    tab,
    onTabChanged,
    categoryKey,
    onCategoryChanged,
    onSelectEmoji,
    onSelectStamp,
    disabled,
  } = props

  let currentStamps: PixivStampItem[] = ALL_PIXIV_STAMPS
  if (categoryKey !== "all") {
    const group = PIXIV_STAMP_CATEGORIES.find((c) => c.key === categoryKey)
    if (group) currentStamps = group.stamps
  }

  const currentCategoryTitle =
    categoryKey === "all"
      ? "全部"
      : PIXIV_STAMP_CATEGORIES.find((c) => c.key === categoryKey)?.title ?? "分类"
  const themeColor = appThemeColor("systemBlue") as Color
  const preferredColorScheme = getPreferredColorScheme()

  return (
    <VStack
      spacing={8}
      padding={{ horizontal: 16, vertical: 10 }}
      presentationCompactAdaptation="popover"
      preferredColorScheme={preferredColorScheme}
      environments={{ colorScheme: preferredColorScheme }}
      frame={{ width: 344, height: 280 }}
    >
      {/* 顶部菜单切换栏 */}
      <HStack
        spacing={8}
        alignment="center"
        frame={{ maxWidth: "infinity" }}
      >
        <Picker
          title="类型"
          value={tab}
          onChanged={(val: string | number) => onTabChanged(String(val))}
          pickerStyle="segmented"
          frame={{ width: 180 }}
        >
          <Text tag="emoji">Emoji 表情</Text>
          <Text tag="stamp">Stamp 贴图</Text>
        </Picker>

        <Spacer />

        {tab === "stamp" ? (
          <Picker
            label={
              <HStack spacing={4} alignment="center">
                <Text font="caption" foregroundStyle={themeColor}>
                  {currentCategoryTitle}
                </Text>
                <Image
                  systemName="line.3.horizontal.decrease.circle"
                  font="caption"
                  foregroundStyle={themeColor}
                />
              </HStack>
            }
            value={categoryKey}
            onChanged={(val: string | number) => onCategoryChanged(String(val))}
          >
            <Text tag="all">全部</Text>
            {PIXIV_STAMP_CATEGORIES.map((cat) => (
              <Text key={cat.key} tag={cat.key}>
                {cat.title}
              </Text>
            ))}
          </Picker>
        ) : null}
      </HStack>

      {/* 内容区域：Emoji 列表 或 Stamp 列表 */}
      {tab === "emoji" ? (
        <ScrollView frame={{ maxWidth: "infinity", maxHeight: 228 }}>
          <LazyVGrid
            columns={[{ size: { type: "adaptive", min: 32, max: 38 }, spacing: 4 }]}
            spacing={6}
          >
            {PIXIV_EMOJIS.map((item) => (
              <Button
                key={item.code}
                action={() => onSelectEmoji(item.code)}
              >
                <CachedImage
                  url={`https://s.pximg.net/common/images/emoji/${item.id}.png`}
                  frame={{ width: 28, height: 28 }}
                  aspectRatioValue={1}
                  cornerRadius={0}
                  contentMode="fit"
                />
              </Button>
            ))}
          </LazyVGrid>
        </ScrollView>
      ) : (
        <ScrollView frame={{ maxWidth: "infinity", maxHeight: 228 }}>
          <LazyVGrid
            columns={[
              { size: 56, spacing: 8 },
              { size: 56, spacing: 8 },
              { size: 56, spacing: 8 },
              { size: 56, spacing: 8 },
              { size: 56 },
            ]}
            spacing={8}
          >
            {currentStamps.map((stamp) => (
              <Button
                key={stamp.id}
                disabled={disabled}
                action={() => onSelectStamp(stamp.id)}
              >
                <CachedImage
                  url={stamp.url}
                  frame={{ width: 56, height: 56 }}
                  aspectRatioValue={1}
                  cornerRadius={6}
                  contentMode="fit"
                />
              </Button>
            ))}
          </LazyVGrid>
        </ScrollView>
      )}
    </VStack>
  )
}
