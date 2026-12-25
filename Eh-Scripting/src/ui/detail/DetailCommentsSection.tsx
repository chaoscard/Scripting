import {
  Button,
  Divider,
  HStack,
  Image,
  NavigationStack,
  ProgressView,
  ScrollView,
  Spacer,
  Text,
  TextField,
  VStack,
  useState,
} from "scripting"
import { triggerHaptic } from "../../platform/haptics"
import { useAuth } from "../../store/appStore"
import type { GalleryComment } from "../../types"
import { GlassSection } from "../components"
import {
  ehAccentColor,
  ehGlass,
  ehInteractiveGlass,
  RADIUS,
  sheetDetents,
  SPACING,
} from "../theme"

export interface DetailCommentsSectionProps {
  comments: GalleryComment[]
  isPostingComment: boolean
  votingCommentId: string | null
  onPostComment: (content: string) => Promise<boolean>
  onVoteComment?: (commentId: string, vote: 1 | -1) => void
}

function CommentCard(props: {
  comment: GalleryComment
  canVote: boolean
  isVoting: boolean
  onVote?: (vote: 1 | -1) => void
}) {
  const { comment, canVote, isVoting, onVote } = props

  return (
    <VStack
      alignment="leading"
      spacing={6}
      padding={SPACING.md}
      frame={{ maxWidth: "infinity", alignment: "leading" }}
      background={{
        style: "tertiarySystemFill",
        shape: { type: "rect", cornerRadius: RADIUS.md },
      }}
    >
      {/* Header row: author + uploader badge + score + timestamp */}
      <HStack alignment="center" spacing={6}>
        <Text
          font="subheadline"
          fontWeight="bold"
          foregroundStyle="label"
          lineLimit={1}
        >
          {comment.author}
        </Text>

        {comment.isUploader ? (
          <Text
            font="caption2"
            fontWeight="bold"
            foregroundStyle="#FFFFFF"
            padding={{ horizontal: 6, vertical: 2 }}
            background={{
              style: ehAccentColor(),
              shape: "capsule",
            }}
            lineLimit={1}
          >
            上传者
          </Text>
        ) : null}

        <Spacer />

        {comment.score ? (
          <Text
            font="caption"
            fontWeight="semibold"
            foregroundStyle={
              comment.votedUp
                ? "systemGreen"
                : comment.votedDown
                  ? "systemRed"
                  : "secondaryLabel"
            }
            monospacedDigit={true}
            lineLimit={1}
          >
            {comment.score}
          </Text>
        ) : null}

        <Text font="caption2" foregroundStyle="tertiaryLabel" lineLimit={1}>
          {comment.postedAt}
        </Text>
      </HStack>

      {/* Comment body */}
      <Text
        font="footnote"
        foregroundStyle="label"
        multilineTextAlignment="leading"
        textSelection={true}
      >
        {comment.text}
      </Text>

      {/* Links if extracted */}
      {comment.links && comment.links.length > 0 ? (
        <VStack alignment="leading" spacing={4} padding={{ top: 2 }}>
          {comment.links.slice(0, 3).map((link, idx) => (
            <Button
              key={`c-link-${comment.id}-${idx}`}
              buttonStyle="plain"
              action={() => {
                triggerHaptic("light")
                void Safari.present(link, false)
              }}
            >
              <HStack spacing={4} alignment="center">
                <Image
                  systemName="link"
                  font="caption2"
                  foregroundStyle="systemBlue"
                />
                <Text
                  font="caption"
                  foregroundStyle="systemBlue"
                  lineLimit={1}
                >
                  {link}
                </Text>
              </HStack>
            </Button>
          ))}
        </VStack>
      ) : null}

      {/* Vote actions row */}
      {canVote && comment.isVotable && onVote ? (
        <HStack spacing={SPACING.md} alignment="center" padding={{ top: 2 }}>
          <Spacer />
          {isVoting ? (
            <ProgressView controlSize="mini" />
          ) : (
            <HStack spacing={SPACING.sm} alignment="center">
              <Button
                buttonStyle="plain"
                action={() => {
                  triggerHaptic("selection")
                  onVote(1)
                }}
              >
                <HStack
                  spacing={4}
                  alignment="center"
                  padding={{ horizontal: 8, vertical: 3 }}
                  glassEffect={ehInteractiveGlass("capsule")}
                >
                  <Image
                    systemName={comment.votedUp ? "hand.thumbsup.fill" : "hand.thumbsup"}
                    font="caption2"
                    foregroundStyle={comment.votedUp ? "systemGreen" : "secondaryLabel"}
                  />
                  <Text
                    font="caption2"
                    foregroundStyle={comment.votedUp ? "systemGreen" : "secondaryLabel"}
                  >
                    赞
                  </Text>
                </HStack>
              </Button>
              <Button
                buttonStyle="plain"
                action={() => {
                  triggerHaptic("selection")
                  onVote(-1)
                }}
              >
                <HStack
                  spacing={4}
                  alignment="center"
                  padding={{ horizontal: 8, vertical: 3 }}
                  glassEffect={ehInteractiveGlass("capsule")}
                >
                  <Image
                    systemName={comment.votedDown ? "hand.thumbsdown.fill" : "hand.thumbsdown"}
                    font="caption2"
                    foregroundStyle={comment.votedDown ? "systemRed" : "secondaryLabel"}
                  />
                  <Text
                    font="caption2"
                    foregroundStyle={comment.votedDown ? "systemRed" : "secondaryLabel"}
                  >
                    踩
                  </Text>
                </HStack>
              </Button>
            </HStack>
          )}
        </HStack>
      ) : null}
    </VStack>
  )
}

function PostCommentSheet(props: {
  isSubmitting: boolean
  onCancel: () => void
  onSendComment: (text: string) => Promise<boolean>
}) {
  const { isSubmitting, onCancel, onSendComment } = props
  const [content, setContent] = useState("")
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const trimmed = content.trim()
  const canSend = trimmed.length >= 10 && !isSubmitting

  const handleSubmit = async () => {
    if (!canSend) return
    setErrorMsg(null)
    const ok = await onSendComment(trimmed)
    if (ok) {
      setContent("")
      onCancel()
    } else {
      setErrorMsg("评论发送失败，请检查登录状态或稍后重试。")
    }
  }

  return (
    <NavigationStack>
      <VStack
        alignment="leading"
        spacing={SPACING.md}
        padding={SPACING.lg}
        frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "topLeading" }}
        navigationTitle="发表评论"
        navigationBarTitleDisplayMode="inline"
        presentationDetents={sheetDetents(["medium", "large"])}
        presentationDragIndicator="visible"
        toolbar={{
          topBarLeading: (
            <Button title="取消" action={onCancel} />
          ),
          topBarTrailing: isSubmitting ? (
            <ProgressView controlSize="small" />
          ) : (
            <Button
              title="发送"
              disabled={!canSend}
              action={() => void handleSubmit()}
            />
          ),
        }}
      >
        <VStack
          alignment="leading"
          spacing={SPACING.sm}
          padding={SPACING.md}
          frame={{ maxWidth: "infinity" }}
          glassEffect={ehGlass({ type: "rect", cornerRadius: RADIUS.lg })}
        >
          <TextField
            title="写下你的评论（E-Hentai 要求至少 10 个字符）…"
            value={content}
            onChanged={setContent}
            axis="vertical"
            autofocus={true}
            lineLimit={{ min: 5, max: 12 }}
          />
          <Divider />
          <HStack alignment="center">
            <Text
              font="caption"
              foregroundStyle={trimmed.length >= 10 ? "secondaryLabel" : "systemOrange"}
            >
              {trimmed.length < 10
                ? `还需输入 ${10 - trimmed.length} 个字符`
                : `已输入 ${trimmed.length} 字符`}
            </Text>
            <Spacer />
            <Text font="caption2" foregroundStyle="tertiaryLabel">
              遵守 E-Hentai 评论规范
            </Text>
          </HStack>
        </VStack>

        {errorMsg ? (
          <Text font="footnote" foregroundStyle="systemRed">
            {errorMsg}
          </Text>
        ) : null}

        <Spacer />
      </VStack>
    </NavigationStack>
  )
}

export function DetailCommentsSection(props: DetailCommentsSectionProps) {
  const {
    comments,
    isPostingComment,
    votingCommentId,
    onPostComment,
    onVoteComment,
  } = props

  const auth = useAuth()
  const accent = ehAccentColor()
  const [showAll, setShowAll] = useState(false)
  const [showPostSheet, setShowPostSheet] = useState(false)

  const visibleComments = showAll ? comments : comments.slice(0, 6)

  return (
    <VStack
      alignment="leading"
      spacing={0}
      sheet={{
        isPresented: showPostSheet,
        onChanged: setShowPostSheet,
        content: (
          <PostCommentSheet
            isSubmitting={isPostingComment}
            onCancel={() => setShowPostSheet(false)}
            onSendComment={onPostComment}
          />
        ),
      }}
    >
      <GlassSection
        title="评论"
        systemImage="bubble.left.and.bubble.right.fill"
        trailing={
          <HStack spacing={SPACING.sm} alignment="center">
            <Text font="caption" foregroundStyle="secondaryLabel" monospacedDigit={true}>
              {comments.length} 条
            </Text>
            {comments.length > 6 ? (
              <Button
                buttonStyle="plain"
                action={() => {
                  triggerHaptic("selection")
                  setShowAll((prev) => !prev)
                }}
              >
                <Text font="caption" fontWeight="semibold" foregroundStyle={accent}>
                  {showAll ? "收起" : "查看全部"}
                </Text>
              </Button>
            ) : null}
          </HStack>
        }
      >
        <VStack alignment="leading" spacing={SPACING.sm}>
          {visibleComments.length > 0 ? (
            visibleComments.map((comment) => (
              <CommentCard
                key={`comment-${comment.id}`}
                comment={comment}
                canVote={auth.isSignedIn}
                isVoting={votingCommentId === comment.id}
                onVote={
                  onVoteComment
                    ? (vote) => onVoteComment(comment.id, vote)
                    : undefined
                }
              />
            ))
          ) : (
            <HStack
              alignment="center"
              frame={{ maxWidth: "infinity" }}
              padding={{ vertical: SPACING.md }}
            >
              <Spacer />
              <Text font="footnote" foregroundStyle="secondaryLabel">
                暂无评论，成为第一位评论者吧
              </Text>
              <Spacer />
            </HStack>
          )}

          {/* Post comment Liquid Glass button */}
          <Button
            buttonStyle="plain"
            frame={{ maxWidth: "infinity" }}
            disabled={!auth.isSignedIn}
            opacity={auth.isSignedIn ? 1 : 0.55}
            action={() => {
              triggerHaptic("light")
              setShowPostSheet(true)
            }}
          >
            <HStack
              spacing={8}
              alignment="center"
              padding={{ horizontal: 14, vertical: 11 }}
              frame={{ maxWidth: "infinity" }}
              glassEffect={ehInteractiveGlass({ type: "rect", cornerRadius: RADIUS.md })}
            >
              <Spacer />
              <Image
                systemName="square.and.pencil"
                font="subheadline"
                foregroundStyle={auth.isSignedIn ? accent : "secondaryLabel"}
              />
              <Text font="subheadline" fontWeight="semibold" foregroundStyle="label">
                {auth.isSignedIn ? "发表评论" : "登录后可发表评论"}
              </Text>
              <Spacer />
            </HStack>
          </Button>
        </VStack>
      </GlassSection>
    </VStack>
  )
}
