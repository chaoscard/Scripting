import { Circle, Device, Rectangle, ZStack, useEffect, useMemo, useState } from "scripting"

/**
 * 静谧暮岩背景（供启动页、登录页与权限引导页复用）
 * 纯代码原生渲染，零图片资源依赖、零 FileManager 读取，保证冷启动第 0 毫秒同步渲染。
 * 以低饱和深石墨灰为基底，辅以大尺度柔白雾光与石板灰漫射，突出纯白品牌字与液态玻璃控件。
 */
export function DreamyFluidBackground(props?: {
  children?: any
}) {
  const [screenSize, setScreenSize] = useState(() => ({
    width: typeof Device !== "undefined" && Device.screen?.width ? Device.screen.width : 393,
    height: typeof Device !== "undefined" && Device.screen?.height ? Device.screen.height : 852,
  }))

  useEffect(() => {
    if (typeof Device === "undefined" || typeof Device.addOrientationListener !== "function") return
    const update = () => {
      setScreenSize({
        width: Device.screen.width,
        height: Device.screen.height,
      })
    }
    Device.addOrientationListener(update)
    return () => {
      Device.removeOrientationListener(update)
    }
  }, [])

  const lights = useMemo(() => {
    const w = screenSize.width > 0 ? screenSize.width : 393
    const h = screenSize.height > 0 ? screenSize.height : 852
    const minDim = Math.min(w, h)
    const maxDim = Math.max(w, h)
    const isPad = typeof Device !== "undefined" && Device.isiPad

    return {
      // 顶部柔和天光：超大尺度低饱和银白雾光，自然提亮上部留白
      topVeil: {
        size: Math.round(isPad ? maxDim * 0.72 : Math.max(480, maxDim * 0.70)),
        x: Math.round(w * 0.10),
        y: Math.round(-h * 0.38),
      },
      // 左下石板灰暗光：与顶部形成克制的对角明暗层次
      bottomSlate: {
        size: Math.round(isPad ? maxDim * 0.60 : Math.max(380, maxDim * 0.56)),
        x: Math.round(-w * 0.30),
        y: Math.round(h * 0.36),
      },
      // 中央柔光呼吸层：轻托品牌字与按钮
      centerHalo: {
        size: Math.round(isPad ? maxDim * 0.46 : Math.max(280, maxDim * 0.44)),
        x: 0,
        y: Math.round(-h * 0.04),
      },
      blurRadius: isPad ? Math.max(76, Math.round(minDim * 0.11)) : 72,
    }
  }, [screenSize.width, screenSize.height])

  return (
    <ZStack
      alignment="center"
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      ignoresSafeArea={true}
      clipped={true}
      background="#0E1014"
    >
      {/* 1. 沉静深石墨基底渐变 */}
      <Rectangle
        fill={{
          colors: ["#171A20", "#101217", "#0A0C10"],
          startPoint: "topLeading",
          endPoint: "bottomTrailing",
        }}
        frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
        ignoresSafeArea={true}
      />

      {/* 2. 克制的单色系大尺度柔光层 */}
      <ZStack
        frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
        ignoresSafeArea={true}
        clipped={true}
        blur={lights.blurRadius}
      >
        {/* 顶部银白雾光 */}
        <Circle
          fill="rgba(218, 226, 238, 0.14)"
          frame={{ width: lights.topVeil.size, height: lights.topVeil.size }}
          offset={{ x: lights.topVeil.x, y: lights.topVeil.y }}
        />

        {/* 左下冷石板柔光 */}
        <Circle
          fill="rgba(148, 163, 184, 0.10)"
          frame={{ width: lights.bottomSlate.size, height: lights.bottomSlate.size }}
          offset={{ x: lights.bottomSlate.x, y: lights.bottomSlate.y }}
        />

        {/* 中央极微弱柔白呼吸光 */}
        <Circle
          fill="rgba(255, 255, 255, 0.045)"
          frame={{ width: lights.centerHalo.size, height: lights.centerHalo.size }}
          offset={{ x: lights.centerHalo.x, y: lights.centerHalo.y }}
        />
      </ZStack>

      {/* 3. 轻柔底部压暗层次，收住视觉重心 */}
      <Rectangle
        fill={{
          colors: [
            "rgba(0, 0, 0, 0.0)",
            "rgba(0, 0, 0, 0.06)",
            "rgba(0, 0, 0, 0.22)",
          ],
          startPoint: "top",
          endPoint: "bottom",
        }}
        frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
        ignoresSafeArea={true}
      />

      {props?.children ?? null}
    </ZStack>
  )
}

export default DreamyFluidBackground
