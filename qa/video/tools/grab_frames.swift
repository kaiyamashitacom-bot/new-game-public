// mp4 の中から何コマかを PNG に取り出して確かめる (検証部)。AVAssetImageGenerator だけ使う。
//   swift qa/video/tools/grab_frames.swift <in.mp4> <出す所> 3 20.5 100 …(秒)
import AVFoundation
import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

let a = CommandLine.arguments
let asset = AVURLAsset(url: URL(fileURLWithPath: a[1]))
let out = URL(fileURLWithPath: a[2])
try FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
let gen = AVAssetImageGenerator(asset: asset)
gen.requestedTimeToleranceBefore = .zero
gen.requestedTimeToleranceAfter = .zero
let sem = DispatchSemaphore(value: 0)
Task {
  let d = try await asset.load(.duration)
  let tracks = try await asset.loadTracks(withMediaType: .video)
  if let tr = tracks.first {
    let sz = try await tr.load(.naturalSize)
    let fps = try await tr.load(.nominalFrameRate)
    let br = try await tr.load(.estimatedDataRate)
    print("長さ \(String(format: "%.1f", d.seconds)) 秒・\(Int(sz.width))×\(Int(sz.height))・\(fps) fps・\(Int(br / 1000)) kbps")
  }
  for s in a.dropFirst(3) {
    let t = CMTime(seconds: Double(s)!, preferredTimescale: 600)
    let (img, _) = try await gen.image(at: t)
    let f = out.appendingPathComponent("f_\(s).png")
    let dst = CGImageDestinationCreateWithURL(f as CFURL, UTType.png.identifier as CFString, 1, nil)!
    CGImageDestinationAddImage(dst, img, nil)
    CGImageDestinationFinalize(dst)
    print("出した", f.path)
  }
  sem.signal()
}
sem.wait()
