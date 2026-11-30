# Public KHANZAMA example

Non-personal demonstration assets for `/example` and `/ar/example`.

- `example.jpg`: 720 × 1080 JPEG, format-converted/resized from the existing AI-generated `public/postcards/march-8-v1.webp`. Original generation provenance is in `public/postcards/provenance.json` (entry `march-8`). The artwork shows flowers, not a customer photograph. EXIF/XMP and Photoshop/IPTC JPEG segments were removed losslessly; decoded RGBA pixels remained byte-identical (SHA-256 `19d88176e07804c35339f5687497868054fc0ba1b6e4b8d6279918edea98d144`), so the tracking target remains unchanged.
- `example.mp4`: 10-second, silent H.264 animation of that same artwork, 720 × 1080, 24 fps. A gentle 6% zoom/pan illustrates playback; it is explicitly described as a demonstration animation, not live-action footage. The KHANZAMA app icon is baked into the lower-right corner.
- `example.mind`: MindAR target compiled from exactly `example.jpg` using the existing `OfflineCompiler`, not from a video frame or modified marker.

Produced using the installed FFmpeg skill `insert.py` and `overlay.py`. No customer uploads or personal media are included. This permanent public showcase is separate from account-owned 72-hour trial works.
