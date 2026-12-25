import { getCookies, getSettings } from "../store/appStore"
import type { GalleryDetail, GalleryHost, GalleryPreviewItem } from "../types"
import { ehFetchText, ehPostApi, ehPostForm } from "./client"
import { EhApiError } from "./errors"
import { parseGalleryDetailHtml, parsePreviewItemsHtml } from "./parsers/detailParser"
import {
  buildAddFavoriteUrl,
  buildFavoritesUrl,
  buildGalleryDetailUrl,
} from "./urlBuilder"

export async function fetchGalleryDetail(
  gid: string,
  token: string,
  options: {
    host?: GalleryHost
    showAllComments?: boolean
    signal?: AbortSignal
  } = {}
): Promise<GalleryDetail> {
  const host = options.host ?? getSettings().host
  const url = buildGalleryDetailUrl(host, gid, token, {
    showAllComments: options.showAllComments ?? true,
    bypassWarning: true,
  })
  const res = await ehFetchText(url, { host, signal: options.signal })
  return parseGalleryDetailHtml(res.text, gid, token, buildGalleryDetailUrl(host, gid, token))
}

/**
 * Fetches a specific 0-based preview grid page (`?p=pageNum`) of a gallery.
 */
export async function fetchGalleryPreviews(
  gid: string,
  token: string,
  pageNum: number,
  options: {
    host?: GalleryHost
    signal?: AbortSignal
  } = {}
): Promise<GalleryPreviewItem[]> {
  const host = options.host ?? getSettings().host
  const url = buildGalleryDetailUrl(host, gid, token, {
    pageNum,
    bypassWarning: true,
  })
  const res = await ehFetchText(url, { host, signal: options.signal })
  return parsePreviewItemsHtml(res.text)
}

/**
 * Adds a gallery to favorite folder `favIndex` (0..9) with an optional note.
 */
export async function addGalleryToFavorites(
  gid: string,
  token: string,
  favIndex: number,
  note = "",
  host: GalleryHost = getSettings().host
): Promise<void> {
  const clamped = Math.max(0, Math.min(9, Math.round(favIndex)))
  const url = buildAddFavoriteUrl(host, gid, token)
  await ehPostForm(
    url,
    {
      favcat: String(clamped),
      favnote: note,
      apply: "Add to Favorites",
      update: "1",
    },
    { host }
  )
}

/**
 * Removes a gallery from the user's favorites.
 */
export async function removeGalleryFromFavorites(
  gid: string,
  host: GalleryHost = getSettings().host
): Promise<void> {
  const url = buildFavoritesUrl(host, -1)
  await ehPostForm(
    url,
    {
      ddact: "delete",
      "modifygids[]": gid,
      apply: "Apply",
    },
    { host }
  )
}

/**
 * Submits a star rating for a gallery via `api.php` `method: "rategallery"`.
 * Accepts either star rating `0.5..5.0` (e.g. `4.5`) or raw integer `1..10` if `isRawHalfStars` is true.
 */
export async function rateGallery(params: {
  gid: string
  token: string
  rating: number
  apiKey: string
  apiUid?: string
  host?: GalleryHost
}): Promise<{ ratingAvg?: number; ratingCount?: number }> {
  const host = params.host ?? getSettings().host
  const uidStr = params.apiUid || getCookies().ipb_member_id
  const apiuid = parseInt(uidStr, 10)
  const gidNum = parseInt(params.gid, 10)

  if (!Number.isFinite(apiuid) || !params.apiKey) {
    throw new EhApiError("loginRequired", "请先登录 E-Hentai 账号后再进行评分。")
  }
  if (!Number.isFinite(gidNum)) {
    throw new EhApiError("parseFailed", "无效的画廊 ID。")
  }

  // E-Hentai API expects integer 1..10 (half-star units)
  const rawRating =
    params.rating <= 5
      ? Math.max(1, Math.min(10, Math.round(params.rating * 2)))
      : Math.max(1, Math.min(10, Math.round(params.rating)))

  const { json } = await ehPostApi<{
    error?: string
    rating_avg?: number
    rating_cnt?: number
  }>(host, {
    method: "rategallery",
    apiuid,
    apikey: params.apiKey,
    gid: gidNum,
    token: params.token,
    rating: rawRating,
  })

  if (json.error) {
    throw new EhApiError("httpError", `评分失败：${json.error}`)
  }

  return {
    ratingAvg: json.rating_avg,
    ratingCount: json.rating_cnt,
  }
}

/**
 * Posts a new comment to a gallery detail page.
 */
export async function postGalleryComment(
  gid: string,
  token: string,
  content: string,
  host: GalleryHost = getSettings().host
): Promise<void> {
  const trimmed = content.trim()
  if (!trimmed) {
    throw new EhApiError("parseFailed", "评论内容不能为空。")
  }
  const url = buildGalleryDetailUrl(host, gid, token)
  await ehPostForm(url, { commenttext_new: trimmed }, { host })
}

/**
 * Edits an existing comment posted by the signed-in user.
 */
export async function editGalleryComment(
  gid: string,
  token: string,
  commentId: string,
  content: string,
  host: GalleryHost = getSettings().host
): Promise<void> {
  const trimmed = content.trim()
  if (!trimmed) {
    throw new EhApiError("parseFailed", "评论内容不能为空。")
  }
  const url = buildGalleryDetailUrl(host, gid, token)
  await ehPostForm(
    url,
    {
      edit_comment: commentId,
      commenttext_edit: trimmed,
    },
    { host }
  )
}

/**
 * Votes up (+1) or down (-1) on a gallery comment via `api.php` `method: "votecomment"`.
 */
export async function voteGalleryComment(params: {
  gid: string
  token: string
  commentId: string
  vote: 1 | -1
  apiKey: string
  apiUid?: string
  host?: GalleryHost
}): Promise<{ commentId: number; score: number; vote: number }> {
  const host = params.host ?? getSettings().host
  const apiuid = parseInt(params.apiUid || getCookies().ipb_member_id, 10)
  const gidNum = parseInt(params.gid, 10)
  const commentNum = parseInt(params.commentId, 10)

  if (!Number.isFinite(apiuid) || !params.apiKey) {
    throw new EhApiError("loginRequired", "请先登录后再给评论投票。")
  }

  const { json } = await ehPostApi<{
    error?: string
    comment_id?: number
    comment_score?: number
    comment_vote?: number
  }>(host, {
    method: "votecomment",
    apiuid,
    apikey: params.apiKey,
    gid: gidNum,
    token: params.token,
    comment_id: commentNum,
    comment_vote: params.vote,
  })

  if (json.error) {
    throw new EhApiError("httpError", `投票失败：${json.error}`)
  }

  return {
    commentId: Number(json.comment_id ?? commentNum),
    score: Number(json.comment_score ?? 0),
    vote: Number(json.comment_vote ?? 0),
  }
}

/**
 * Votes up (+1) or down (-1) on a gallery tag via `api.php` `method: "taggallery"`.
 */
export async function voteGalleryTag(params: {
  gid: string
  token: string
  tag: string
  vote: 1 | -1
  apiKey: string
  apiUid?: string
  host?: GalleryHost
}): Promise<void> {
  const host = params.host ?? getSettings().host
  const apiuid = parseInt(params.apiUid || getCookies().ipb_member_id, 10)
  const gidNum = parseInt(params.gid, 10)

  if (!Number.isFinite(apiuid) || !params.apiKey) {
    throw new EhApiError("loginRequired", "请先登录后再对标签投票。")
  }

  const { json } = await ehPostApi<{ error?: string }>(host, {
    method: "taggallery",
    apiuid,
    apikey: params.apiKey,
    gid: gidNum,
    token: params.token,
    tags: params.tag,
    vote: params.vote,
  })

  if (json.error) {
    throw new EhApiError("httpError", `标签投票失败：${json.error}`)
  }
}
