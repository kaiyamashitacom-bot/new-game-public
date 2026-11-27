// 使い方の動画 (LINE 用 mp4) を作る (検証部)。この Mac にある物だけ (AVFoundation の AVAssetWriter・CoreGraphics・CoreText)。
//   swiftc -O qa/video/tools/make_mp4.swift -o <scratch>/make_mp4
//   <scratch>/make_mp4 qa/video/scenes.json qa/video/shots qa/video/stormring_guide.mp4
// 画面 1920×1080・30 fps・H.264 (High)。上 884 px に画面写真 (1917×884)、下 196 px に字幕の帯 (焼き込み、音なし)。
import AVFoundation
import CoreGraphics
import CoreText
import Foundation
import ImageIO

let W = 1920, H = 1080, FPS: Int32 = 30
let SHOT_H = 884.0, BAND_H = Double(H) - SHOT_H
let FADE = 0.35

struct Cap: Decodable { let t: String; let d: Double; let box: [Double]? }
struct Scene: Decodable { let card: Bool?; let chapter: String; let head: String?; let img: String?; let caps: [Cap] }
struct Doc: Decodable { let title: String; let scenes: [Scene] }

let args = CommandLine.arguments
guard args.count >= 4 else { print("使い方: make_mp4 scenes.json shots/ out.mp4"); exit(1) }
let doc = try JSONDecoder().decode(Doc.self, from: Data(contentsOf: URL(fileURLWithPath: args[1])))
let shotDir = URL(fileURLWithPath: args[2])
let outURL = URL(fileURLWithPath: args[3])

let cs = CGColorSpace(name: CGColorSpace.sRGB)!
func rgb(_ r: Double, _ g: Double, _ b: Double, _ a: Double = 1) -> CGColor { CGColor(colorSpace: cs, components: [r, g, b, a])! }
let BG = rgb(0.055, 0.067, 0.086)
let BAND = rgb(0.035, 0.043, 0.055)
let ACCENT = rgb(0.86, 0.70, 0.35)
let WHITE = rgb(0.96, 0.96, 0.94)
let MUTED = rgb(0.62, 0.65, 0.70)

func font(_ size: Double, _ w: Int = 6) -> CTFont { CTFontCreateWithName("HiraginoSans-W\(w)" as CFString, size, nil) }

/// 文を rect の中に 1 行ずつ並べて描く (改行は \n で決める。はみ出すときは字を小さくする)
func drawText(_ ctx: CGContext, _ s: String, _ rect: CGRect, size: Double, weight: Int = 6, color: CGColor, align: CTTextAlignment = .center) {
  let rows = s.components(separatedBy: "\n")
  var sz = size
  while true {
    let f = font(sz, weight)
    let lines = rows.map { r in
      CTLineCreateWithAttributedString(NSAttributedString(string: r, attributes: [
        NSAttributedString.Key(kCTFontAttributeName as String): f,
        NSAttributedString.Key(kCTForegroundColorAttributeName as String): color,
        NSAttributedString.Key(kCTLanguageAttributeName as String): "ja",
      ]))
    }
    let widths = lines.map { CTLineGetTypographicBounds($0, nil, nil, nil) }
    let step = sz * 1.38
    let blockH = sz + step * Double(lines.count - 1)
    if (widths.max() ?? 0) <= rect.width && blockH <= rect.height || sz < 20 {
      // 縦も中央に (1 行めの字の上端から最後の行の字の下端までを、およそ sz の高さとして並べる)
      var base = rect.minY + (rect.height + blockH) / 2 - sz * 0.88
      for (l, w) in zip(lines, widths) {
        let x = align == .center ? rect.minX + (rect.width - w) / 2 : rect.minX
        ctx.textPosition = CGPoint(x: x, y: base)
        CTLineDraw(l, ctx)
        base -= step
      }
      return
    }
    sz -= 2
  }
}

func loadImage(_ name: String) -> CGImage {
  let src = CGImageSourceCreateWithURL(shotDir.appendingPathComponent(name) as CFURL, nil)!
  return CGImageSourceCreateImageAtIndex(src, 0, nil)!
}

func newCtx() -> CGContext {
  CGContext(data: nil, width: W, height: H, bitsPerComponent: 8, bytesPerRow: W * 4, space: cs,
            bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)!
}

let total = doc.scenes.flatMap { $0.caps }.reduce(0) { $0 + $1.d }

/// 字幕 1 つぶんの 1 枚 (画面写真 + 枠 + 字幕の帯)
func compose(_ sc: Scene, _ cap: Cap, startAt: Double) -> CGImage {
  let ctx = newCtx()
  ctx.setFillColor(BG)
  ctx.fill(CGRect(x: 0, y: 0, width: W, height: H))
  if sc.card == true {
    drawText(ctx, sc.head ?? doc.title, CGRect(x: 120, y: Double(H) / 2 + 10, width: Double(W) - 240, height: 200), size: 110, weight: 8, color: WHITE)
    drawText(ctx, cap.t, CGRect(x: 160, y: Double(H) / 2 - 230, width: Double(W) - 320, height: 220), size: 50, weight: 5, color: MUTED)
    ctx.setFillColor(ACCENT)
    ctx.fill(CGRect(x: Double(W) / 2 - 90, y: Double(H) / 2 + 6, width: 180, height: 6))
  } else {
    let img = loadImage(sc.img!)
    let iw = Double(img.width), ih = Double(img.height)
    let s = min(Double(W) / iw, SHOT_H / ih)
    let dw = iw * s, dh = ih * s
    let x0 = (Double(W) - dw) / 2, y0 = Double(H) - dh // 上に寄せる
    ctx.interpolationQuality = .high
    ctx.draw(img, in: CGRect(x: x0, y: y0, width: dw, height: dh))
    if let b = cap.box {
      // 写真の px (左上が原点) → 画面 (左下が原点)
      let r = CGRect(x: x0 + b[0] * s, y: y0 + dh - (b[1] + b[3]) * s, width: b[2] * s, height: b[3] * s).insetBy(dx: -6, dy: -6)
      ctx.saveGState()
      // 枠の外を少し暗く
      ctx.setFillColor(rgb(0, 0, 0, 0.32))
      ctx.addRect(CGRect(x: x0, y: y0, width: dw, height: dh))
      ctx.addPath(CGPath(roundedRect: r, cornerWidth: 18, cornerHeight: 18, transform: nil))
      ctx.fillPath(using: .evenOdd)
      ctx.setStrokeColor(ACCENT)
      ctx.setLineWidth(7)
      ctx.addPath(CGPath(roundedRect: r, cornerWidth: 18, cornerHeight: 18, transform: nil))
      ctx.strokePath()
      ctx.restoreGState()
    }
    // 字幕の帯
    ctx.setFillColor(BAND)
    ctx.fill(CGRect(x: 0, y: 0, width: Double(W), height: BAND_H))
    ctx.setFillColor(ACCENT)
    ctx.fill(CGRect(x: 0, y: BAND_H - 3, width: Double(W), height: 3))
    if !sc.chapter.isEmpty {
      drawText(ctx, sc.chapter, CGRect(x: 36, y: BAND_H - 52, width: 600, height: 44), size: 28, weight: 6, color: ACCENT, align: .left)
    }
    drawText(ctx, cap.t, CGRect(x: 90, y: 22, width: Double(W) - 180, height: BAND_H - 62), size: 42, weight: 6, color: WHITE)
  }
  // いちばん下の進み具合
  ctx.setFillColor(rgb(1, 1, 1, 0.10))
  ctx.fill(CGRect(x: 0, y: 0, width: Double(W), height: 6))
  ctx.setFillColor(ACCENT)
  ctx.fill(CGRect(x: 0, y: 0, width: Double(W) * (startAt + cap.d) / total, height: 6))
  return ctx.makeImage()!
}

// 字幕ごとの 1 枚を先に作る
var segs: [(img: CGImage, d: Double)] = []
var t = 0.0
for sc in doc.scenes {
  for c in sc.caps {
    segs.append((compose(sc, c, startAt: t), c.d))
    t += c.d
  }
}
print("字幕 \(segs.count) 個・長さ \(Int(total)) 秒")

try? FileManager.default.removeItem(at: outURL)
let writer = try AVAssetWriter(outputURL: outURL, fileType: .mp4)
writer.shouldOptimizeForNetworkUse = true
let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
  AVVideoCodecKey: AVVideoCodecType.h264,
  AVVideoWidthKey: W,
  AVVideoHeightKey: H,
  AVVideoCompressionPropertiesKey: [
    AVVideoAverageBitRateKey: 560_000,
    AVVideoMaxKeyFrameIntervalKey: 150,
    AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
    AVVideoExpectedSourceFrameRateKey: FPS,
  ] as [String: Any],
])
input.expectsMediaDataInRealTime = false
let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
  kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
  kCVPixelBufferWidthKey as String: W,
  kCVPixelBufferHeightKey as String: H,
])
writer.add(input)
writer.startWriting()
writer.startSession(atSourceTime: .zero)

func frame(_ draw: (CGContext) -> Void) -> CVPixelBuffer {
  var pb: CVPixelBuffer?
  CVPixelBufferPoolCreatePixelBuffer(nil, adaptor.pixelBufferPool!, &pb)
  let b = pb!
  CVPixelBufferLockBaseAddress(b, [])
  let ctx = CGContext(data: CVPixelBufferGetBaseAddress(b), width: W, height: H, bitsPerComponent: 8, bytesPerRow: CVPixelBufferGetBytesPerRow(b),
                      space: cs, bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)!
  draw(ctx)
  CVPixelBufferUnlockBaseAddress(b, [])
  return b
}

let full = CGRect(x: 0, y: 0, width: W, height: H)
var n: Int64 = 0
var stillCache: (Int, CVPixelBuffer)?
for (i, sg) in segs.enumerated() {
  let frames = Int((sg.d * Double(FPS)).rounded())
  let fadeN = i == 0 ? 0 : Int(FADE * Double(FPS))
  for k in 0..<frames {
    while !input.isReadyForMoreMediaData { Thread.sleep(forTimeInterval: 0.002) }
    let pb: CVPixelBuffer
    if k < fadeN {
      let a = Double(k + 1) / Double(fadeN + 1)
      pb = frame { ctx in
        ctx.draw(segs[i - 1].img, in: full)
        ctx.setAlpha(a)
        ctx.draw(sg.img, in: full)
      }
    } else {
      if stillCache?.0 != i { stillCache = (i, frame { $0.draw(sg.img, in: full) }) }
      pb = stillCache!.1
    }
    adaptor.append(pb, withPresentationTime: CMTime(value: n, timescale: FPS))
    n += 1
  }
}
input.markAsFinished()
let done = DispatchSemaphore(value: 0)
writer.finishWriting { done.signal() }
done.wait()
if writer.status != .completed { print("失敗: \(String(describing: writer.error))"); exit(1) }
let size = (try FileManager.default.attributesOfItem(atPath: outURL.path)[.size] as? NSNumber)?.intValue ?? 0
print("できた \(outURL.path) \(n) 枚・\(String(format: "%.1f", Double(size) / 1_000_000)) MB")
