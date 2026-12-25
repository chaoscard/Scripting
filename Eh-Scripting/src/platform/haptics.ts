export type HapticStyle =
  | "selection"
  | "light"
  | "medium"
  | "heavy"
  | "soft"
  | "rigid"
  | "success"
  | "warning"
  | "error"

let hapticsEnabledResolver: () => boolean = () => true

export function bindHapticsEnabledResolver(resolver: () => boolean): void {
  hapticsEnabledResolver = resolver
}

export function triggerHaptic(style: HapticStyle = "light"): void {
  try {
    if (!hapticsEnabledResolver()) return
    if (typeof HapticFeedback === "undefined") return

    switch (style) {
      case "selection":
        HapticFeedback.selection()
        break
      case "light":
        HapticFeedback.lightImpact()
        break
      case "medium":
        HapticFeedback.mediumImpact()
        break
      case "heavy":
        HapticFeedback.heavyImpact()
        break
      case "soft":
        HapticFeedback.softImpact()
        break
      case "rigid":
        HapticFeedback.rigidImpact()
        break
      case "success":
        HapticFeedback.notificationSuccess()
        break
      case "warning":
        HapticFeedback.notificationWarning()
        break
      case "error":
        HapticFeedback.notificationError()
        break
    }
  } catch {
    // Hardware or environment without haptics support
  }
}
