import {
  Button,
  Form,
  HStack,
  Image,
  NavigationStack,
  ProgressView,
  Section,
  Spacer,
  Text,
  TextField,
  VStack,
  useState,
  type Color,
} from "scripting"
import {
  applyCookies,
  fetchIgneousCookie,
  parseCookieString,
  signOut,
  verifyCookies,
} from "../../api/auth"
import { EH_FORUMS_LOGIN_URL } from "../../config"
import { triggerHaptic } from "../../platform/haptics"
import { getCookies, useAuth, useSettings } from "../../store"
import type { CookieVerificationResult } from "../../types"
import {
  ehAccentColor,
  sheetDetents,
  SPACING,
  unifiedTopBar,
} from "../theme"

export interface AccountLoginSheetProps {
  onClose: () => void
}

export function AccountLoginSheet(props: AccountLoginSheetProps) {
  const { onClose } = props
  const auth = useAuth()
  const [settings] = useSettings()

  const [memberId, setMemberId] = useState(auth.cookies.ipb_member_id)
  const [passHash, setPassHash] = useState(auth.cookies.ipb_pass_hash)
  const [igneous, setIgneous] = useState(auth.cookies.igneous)
  const [sk, setSk] = useState(auth.cookies.sk ?? "")

  const [busy, setBusy] = useState(false)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)
  const [statusKind, setStatusKind] = useState<"info" | "success" | "error">("info")

  function setStatus(kind: "info" | "success" | "error", msg: string) {
    setStatusKind(kind)
    setStatusMessage(msg)
  }

  async function handleWebViewLogin() {
    if (busy) return
    setBusy(true)
    setStatus("info", "正在打开 E-Hentai 官方登录页，登录完成后关闭页面即可自动读取 Cookie…")

    const webView = new WebViewController({ ephemeral: true })
    let capturedMemberId = ""
    let capturedPassHash = ""
    let capturedIgneous = ""
    let capturedSk = ""

    const extractFromCookies = async () => {
      try {
        const all = await webView.getAllCookies()
        for (const c of all) {
          const domain = String(c.domain ?? "").toLowerCase()
          if (!domain.includes("e-hentai.org") && !domain.includes("exhentai.org")) {
            continue
          }
          if (c.name === "ipb_member_id" && c.value) capturedMemberId = String(c.value)
          if (c.name === "ipb_pass_hash" && c.value) capturedPassHash = String(c.value)
          if (
            c.name === "igneous" &&
            c.value &&
            c.value !== "mystery" &&
            c.value !== "expired"
          ) {
            capturedIgneous = String(c.value)
          }
          if (c.name === "sk" && c.value) capturedSk = String(c.value)
        }
      } catch {}
    }

    try {
      webView.shouldAllowRequest = async () => {
        await extractFromCookies()
        return true
      }
      await webView.loadURL(EH_FORUMS_LOGIN_URL)
      await webView.present({
        navigationTitle: "E-Hentai 网页登录",
        fullscreen: false,
      })
      await extractFromCookies()
    } catch (err: any) {
      setStatus("error", `打开登录页失败：${err instanceof Error ? err.message : "未知错误"}`)
    } finally {
      try {
        webView.dispose()
      } catch {}
    }

    if (capturedMemberId && capturedPassHash) {
      setMemberId(capturedMemberId)
      setPassHash(capturedPassHash)
      if (capturedIgneous) setIgneous(capturedIgneous)
      if (capturedSk) setSk(capturedSk)

      applyCookies({
        ipb_member_id: capturedMemberId,
        ipb_pass_hash: capturedPassHash,
        igneous: capturedIgneous || igneous,
        sk: capturedSk || sk,
      })

      setStatus("info", "已捕获登录凭证，正在验证账号并尝试获取 ExHentai 权限…")
      try {
        const result = await verifyCookies(settings.host)
        applyVerificationResult(result)
      } catch (err: any) {
        setStatus(
          "error",
          err instanceof Error ? err.message : "Cookie 验证失败，请稍后重试。"
        )
      }
    } else if (!statusMessage || statusKind !== "error") {
      setStatus(
        "info",
        "未检测到登录 Cookie。若已在网页完成登录，请确认未退出登录页或改用下方手动粘贴 Cookie。"
      )
    }

    setBusy(false)
  }

  function applyVerificationResult(result: CookieVerificationResult) {
    const latest = getCookies()
    if (latest.igneous && !igneous) {
      setIgneous(latest.igneous)
    }
    if (result.valid) {
      triggerHaptic("success")
      setStatus("success", result.message || "账号验证成功！")
    } else {
      triggerHaptic("error")
      setStatus("error", result.message || "Cookie 无效或已过期。")
    }
  }

  async function handleSaveAndVerify() {
    if (busy) return
    const mId = memberId.trim()
    const pHash = passHash.trim()
    const ig = igneous.trim()
    const skVal = sk.trim()

    if (!mId || !pHash) {
      triggerHaptic("warning")
      setStatus("error", "请至少填写 ipb_member_id 和 ipb_pass_hash。")
      return
    }

    setBusy(true)
    setStatus("info", "正在保存并验证 Cookie…")
    try {
      applyCookies({
        ipb_member_id: mId,
        ipb_pass_hash: pHash,
        igneous: ig,
        sk: skVal,
      })
      const result = await verifyCookies(settings.host, {
        ipb_member_id: mId,
        ipb_pass_hash: pHash,
        igneous: ig,
        sk: skVal,
      })
      if (result.exHentaiAccessible && !ig) {
        const refreshed = await fetchIgneousCookie()
        if (refreshed) setIgneous(refreshed)
      }
      applyVerificationResult(result)
    } catch (err: any) {
      triggerHaptic("error")
      setStatus("error", err instanceof Error ? err.message : "验证失败，请检查网络。")
    } finally {
      setBusy(false)
    }
  }

  async function handlePasteCookies() {
    try {
      const text = await Pasteboard.getString()
      if (!text || !text.trim()) {
        setStatus("error", "剪贴板为空，请先复制 Cookie 字符串。")
        return
      }
      const parsed = parseCookieString(text)
      const hasAny = Boolean(
        parsed.ipb_member_id || parsed.ipb_pass_hash || parsed.igneous || parsed.sk
      )
      if (!hasAny) {
        setStatus(
          "error",
          "未在剪贴板中识别到 ipb_member_id / ipb_pass_hash / igneous 字段。"
        )
        return
      }
      if (parsed.ipb_member_id) setMemberId(parsed.ipb_member_id)
      if (parsed.ipb_pass_hash) setPassHash(parsed.ipb_pass_hash)
      if (parsed.igneous) setIgneous(parsed.igneous)
      if (parsed.sk) setSk(parsed.sk)
      triggerHaptic("light")
      setStatus("success", "已从剪贴板解析 Cookie，请点击「保存并验证登录」。")
    } catch {
      setStatus("error", "无法读取剪贴板内容。")
    }
  }

  function handleCopyCookies() {
    const parts: string[] = []
    if (memberId.trim()) parts.push(`ipb_member_id=${memberId.trim()}`)
    if (passHash.trim()) parts.push(`ipb_pass_hash=${passHash.trim()}`)
    if (igneous.trim()) parts.push(`igneous=${igneous.trim()}`)
    if (sk.trim()) parts.push(`sk=${sk.trim()}`)
    if (parts.length === 0) return
    try {
      void Pasteboard.setString(parts.join("; "))
      triggerHaptic("light")
      setStatus("success", "已复制当前 Cookie 到剪贴板。")
    } catch {}
  }

  function handleSignOut() {
    triggerHaptic("warning")
    signOut()
    setMemberId("")
    setPassHash("")
    setIgneous("")
    setSk("")
    setStatus("info", "已退出当前账号并清除本地 Cookie。")
  }

  const statusColor: Color =
    statusKind === "success"
      ? "systemGreen"
      : statusKind === "error"
        ? "systemRed"
        : "secondaryLabel"

  return (
    <NavigationStack presentationDetents={sheetDetents(["large"])}>
      <Form
        navigationTitle="账号与 Cookie 登录"
        navigationBarTitleDisplayMode="inline"
        {...unifiedTopBar()}
        toolbar={{
          topBarLeading: [
            <Button key="login-done" title="完成" action={onClose} />,
          ],
        }}
      >
        {/* Current Status */}
        <Section header={<Text>当前账号状态</Text>}>
          <HStack alignment="center" spacing={SPACING.md}>
            <Image
              systemName={
                auth.isSignedIn
                  ? "checkmark.seal.fill"
                  : "person.crop.circle.badge.questionmark"
              }
              font="title2"
              foregroundStyle={auth.isSignedIn ? ehAccentColor() : "secondaryLabel"}
            />
            <VStack alignment="leading" spacing={3}>
              <Text font="headline" foregroundStyle="label">
                {auth.isSignedIn
                  ? auth.user.displayName || `UID: ${auth.cookies.ipb_member_id}`
                  : "未登录（游客模式）"}
              </Text>
              <Text font="caption" foregroundStyle="secondaryLabel">
                {auth.isSignedIn
                  ? auth.exHentaiAccessible
                    ? "E-Hentai 与 ExHentai 里站均可访问"
                    : "已登录 E-Hentai（尚未获取 ExHentai 权限）"
                  : "登录后可使用收藏夹、关注流、评分、评论与里站访问"}
              </Text>
            </VStack>
          </HStack>

          {statusMessage ? (
            <HStack alignment="top" spacing={8}>
              {busy ? <ProgressView progressViewStyle="circular" /> : null}
              <Text font="footnote" foregroundStyle={statusColor}>
                {statusMessage}
              </Text>
            </HStack>
          ) : null}
        </Section>

        {/* WebView Login */}
        <Section
          header={<Text>官方网页登录</Text>}
          footer={
            <Text>
              在内置浏览器登录 E-Hentai 论坛，完成验证并登录成功后关闭浏览器窗口即可自动导入 Cookie。
            </Text>
          }
        >
          <Button
            buttonStyle="glassProminent"
            tint={ehAccentColor()}
            disabled={busy}
            action={() => void handleWebViewLogin()}
          >
            <HStack
              alignment="center"
              spacing={8}
              frame={{ maxWidth: "infinity", alignment: "center" }}
            >
              <Image systemName="safari.fill" font="subheadline" />
              <Text font="subheadline" fontWeight="semibold">
                {busy ? "正在处理…" : "打开 E-Hentai 网页登录"}
              </Text>
            </HStack>
          </Button>
        </Section>

        {/* Manual Cookie Editor */}
        <Section
          header={<Text>手动编辑 Cookie</Text>}
          footer={
            <Text>
              支持直接从剪贴板粘贴整段 Cookie 字符串（如 ipb_member_id=...; ipb_pass_hash=...; igneous=...）。
            </Text>
          }
        >
          <HStack alignment="center" spacing={SPACING.sm}>
            <Text font="caption" foregroundStyle="secondaryLabel" frame={{ width: 112, alignment: "leading" }}>
              ipb_member_id
            </Text>
            <TextField
              title="ipb_member_id"
              prompt="必填"
              value={memberId}
              autocorrectionDisabled={true}
              textInputAutocapitalization="never"
              onChanged={setMemberId}
            />
          </HStack>

          <HStack alignment="center" spacing={SPACING.sm}>
            <Text font="caption" foregroundStyle="secondaryLabel" frame={{ width: 112, alignment: "leading" }}>
              ipb_pass_hash
            </Text>
            <TextField
              title="ipb_pass_hash"
              prompt="必填"
              value={passHash}
              autocorrectionDisabled={true}
              textInputAutocapitalization="never"
              onChanged={setPassHash}
            />
          </HStack>

          <HStack alignment="center" spacing={SPACING.sm}>
            <Text font="caption" foregroundStyle="secondaryLabel" frame={{ width: 112, alignment: "leading" }}>
              igneous
            </Text>
            <TextField
              title="igneous"
              prompt="ExHentai 里站凭证（可选）"
              value={igneous}
              autocorrectionDisabled={true}
              textInputAutocapitalization="never"
              onChanged={setIgneous}
            />
          </HStack>

          <HStack alignment="center" spacing={SPACING.sm}>
            <Text font="caption" foregroundStyle="secondaryLabel" frame={{ width: 112, alignment: "leading" }}>
              sk
            </Text>
            <TextField
              title="sk"
              prompt="可选"
              value={sk}
              autocorrectionDisabled={true}
              textInputAutocapitalization="never"
              onChanged={setSk}
            />
          </HStack>

          <Button
            title="从剪贴板智能粘贴 Cookie"
            systemImage="doc.on.clipboard"
            disabled={busy}
            action={() => void handlePasteCookies()}
          />

          <Button
            title={busy ? "正在验证登录状态…" : "保存并验证登录"}
            systemImage="checkmark.shield.fill"
            tint={ehAccentColor()}
            disabled={busy}
            action={() => void handleSaveAndVerify()}
          />

          {memberId.trim() || passHash.trim() ? (
            <Button
              title="复制当前 Cookie"
              systemImage="doc.on.doc"
              action={handleCopyCookies}
            />
          ) : null}
        </Section>

        {auth.isSignedIn ? (
          <Section>
            <Button
              title="退出登录并清除 Cookie"
              role="destructive"
              tint="systemRed"
              disabled={busy}
              action={handleSignOut}
            />
          </Section>
        ) : null}
      </Form>
    </NavigationStack>
  )
}
