// Dibuja el icono de la app de Mac (tres faders). Uso: icono <carpeta.iconset>
import AppKit
let dir = CommandLine.arguments[1]
for (n, px) in [("16x16", 16), ("16x16@2x", 32), ("32x32", 32), ("32x32@2x", 64), ("128x128", 128), ("128x128@2x", 256), ("256x256", 256), ("256x256@2x", 512), ("512x512", 512), ("512x512@2x", 1024)] {
  let r = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: px, pixelsHigh: px, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
  NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: r); let k = CGFloat(px) / 1024
  let t = NSAffineTransform(); t.scale(by: k); t.concat()
  let f = NSBezierPath(roundedRect: NSRect(x: 100, y: 100, width: 824, height: 824), xRadius: 186, yRadius: 186)
  NSGradient(starting: NSColor(red: 0.20, green: 0.17, blue: 0.15, alpha: 1), ending: NSColor(red: 0.07, green: 0.065, blue: 0.06, alpha: 1))!.draw(in: f, angle: -90)
  for (i, (c, v)) in [(NSColor(red: 0.24, green: 0.86, blue: 0.36, alpha: 1), 0.72), (NSColor(red: 1, green: 0.48, blue: 0.2, alpha: 1), 0.42), (NSColor(red: 0.25, green: 0.53, blue: 1, alpha: 1), 0.6)].enumerated() {
    let x = 300 + CGFloat(i) * 212, y0: CGFloat = 250, h: CGFloat = 524, y = y0 + h * CGFloat(v)
    NSColor(white: 0, alpha: 0.65).setFill(); NSBezierPath(roundedRect: NSRect(x: x - 20, y: y0, width: 40, height: h), xRadius: 20, yRadius: 20).fill()
    c.setFill(); NSBezierPath(roundedRect: NSRect(x: x - 20, y: y0, width: 40, height: y - y0), xRadius: 20, yRadius: 20).fill()
    NSColor(white: 0.95, alpha: 1).setFill(); NSBezierPath(roundedRect: NSRect(x: x - 72, y: y - 50, width: 144, height: 100), xRadius: 26, yRadius: 26).fill()
    NSColor(white: 0.15, alpha: 1).setFill(); NSRect(x: x - 50, y: y - 6, width: 100, height: 12).fill()
  }
  try! r.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: "\(dir)/icon_\(n).png"))
}
