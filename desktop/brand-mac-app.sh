#!/bin/bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
SRC_PNG="$ROOT_DIR/relay/public/icon-512.png"
ICNS_OUT="$ROOT_DIR/desktop/TalkTalk.icns"
ELECTRON_APP="$ROOT_DIR/node_modules/electron/dist/Electron.app"
TARGET_APP="$HOME/Applications/TalkTalk.app"

if [ ! -f "$SRC_PNG" ]; then
  echo "Source icon not found: $SRC_PNG" >&2
  exit 1
fi

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

# 1. Generate rounded macOS squircle-style 1024x1024 icon using native macOS AppKit (zero deps)
BASE_PNG="$TMP_DIR/icon-1024.png"
swift - "$SRC_PNG" "$BASE_PNG" <<'SWIFT' || cp "$SRC_PNG" "$BASE_PNG"
import AppKit
import Foundation

let args = CommandLine.arguments
guard args.count >= 3, let srcImage = NSImage(contentsOfFile: args[1]) else {
    exit(1)
}
let size: CGFloat = 1024
let inner: CGFloat = 832
let margin: CGFloat = (size - inner) / 2
let radius: CGFloat = 188

guard let rep = NSBitmapImageRep(
    bitmapDataPlanes: nil,
    pixelsWide: Int(size),
    pixelsHigh: Int(size),
    bitsPerSample: 8,
    samplesPerPixel: 4,
    hasAlpha: true,
    isPlanar: false,
    colorSpaceName: .deviceRGB,
    bytesPerRow: 0,
    bitsPerPixel: 0
) else { exit(1) }

NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
let ctx = NSGraphicsContext.current!.cgContext
ctx.interpolationQuality = .high

let rect = NSRect(x: margin, y: margin, width: inner, height: inner)
let path = NSBezierPath(roundedRect: rect, xRadius: radius, yRadius: radius)

// Subtle macOS icon drop shadow
ctx.saveGState()
let shadow = NSShadow()
shadow.shadowColor = NSColor(calibratedRed: 0.08, green: 0.07, blue: 0.16, alpha: 0.30)
shadow.shadowOffset = NSSize(width: 0, height: -14)
shadow.shadowBlurRadius = 26
shadow.set()
NSColor.white.setFill()
path.fill()
ctx.restoreGState()

// Clip & draw icon
ctx.saveGState()
path.addClip()
srcImage.draw(in: rect, from: .zero, operation: .sourceOver, fraction: 1.0)
ctx.restoreGState()

NSGraphicsContext.restoreGraphicsState()

guard let pngData = rep.representation(using: .png, properties: [:]) else { exit(1) }
try pngData.write(to: URL(fileURLWithPath: args[2]))
SWIFT

# 2. Build TalkTalk.icns via sips + iconutil
ICONSET="$TMP_DIR/TalkTalk.iconset"
mkdir -p "$ICONSET"
for sz in 16 32 128 256 512; do
  sips -z "$sz" "$sz" "$BASE_PNG" --out "$ICONSET/icon_${sz}x${sz}.png" >/dev/null
  sz2=$((sz * 2))
  sips -z "$sz2" "$sz2" "$BASE_PNG" --out "$ICONSET/icon_${sz}x${sz}@2x.png" >/dev/null
done
iconutil -c icns "$ICONSET" -o "$ICNS_OUT"
echo "[brand] Built $ICNS_OUT"

# 3. Also update local Electron.app branding (for `npx electron .` fallback)
if [ -d "$ELECTRON_APP" ]; then
  cp "$ICNS_OUT" "$ELECTRON_APP/Contents/Resources/electron.icns"
  /usr/libexec/PlistBuddy -c "Set :CFBundleName TalkTalk" "$ELECTRON_APP/Contents/Info.plist" 2>/dev/null || true
  /usr/libexec/PlistBuddy -c "Set :CFBundleDisplayName TalkTalk" "$ELECTRON_APP/Contents/Info.plist" 2>/dev/null || true
  codesign --force --deep --sign - "$ELECTRON_APP" >/dev/null 2>&1 || true
  touch "$ELECTRON_APP"
  echo "[brand] Updated local Electron.app display name & icon"
fi

# 4. Create native ~/Applications/TalkTalk.app (zero terminal window, symlinks to live repo!)
if [ -d "$ELECTRON_APP" ]; then
  mkdir -p "$HOME/Applications"
  rm -rf "$TARGET_APP"
  cp -R "$ELECTRON_APP" "$TARGET_APP"
  cp "$ICNS_OUT" "$TARGET_APP/Contents/Resources/electron.icns"
  /usr/libexec/PlistBuddy -c "Set :CFBundleName TalkTalk" "$TARGET_APP/Contents/Info.plist" 2>/dev/null || true
  /usr/libexec/PlistBuddy -c "Set :CFBundleDisplayName TalkTalk" "$TARGET_APP/Contents/Info.plist" 2>/dev/null || true
  /usr/libexec/PlistBuddy -c "Set :CFBundleIdentifier com.talktalk.desktop" "$TARGET_APP/Contents/Info.plist" 2>/dev/null || true
  rm -rf "$TARGET_APP/Contents/Resources/default_app.asar" "$TARGET_APP/Contents/Resources/app"
  ln -s "$ROOT_DIR" "$TARGET_APP/Contents/Resources/app"
  codesign --force --deep --sign - "$TARGET_APP" >/dev/null 2>&1 || true
  touch "$TARGET_APP"
  echo "[brand] Installed native app: $TARGET_APP"
fi

# 5. Ensure company Mac ephemeral mode is persisted in desktop_config.json
mkdir -p "$ROOT_DIR/data"
python3 - "$ROOT_DIR/data/desktop_config.json" <<'PY'
import json, pathlib, sys
p = pathlib.Path(sys.argv[1])
cfg = {}
if p.exists():
    try:
        cfg = json.loads(p.read_text()) or {}
    except Exception:
        cfg = {}
cfg.setdefault("ephemeral", True)
p.write_text(json.dumps(cfg, indent=2, ensure_ascii=False))
PY
