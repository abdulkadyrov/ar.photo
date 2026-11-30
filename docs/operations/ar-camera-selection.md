# AR capture lens selection

The public QR scanner and direct AR viewer share `prepareArCamera`. It obtains camera permission, enumerates exposed lenses, and selects a positively identified ordinary rear camera by exact device ID before attaching the stream to the visible video. Composite, telephoto, ultrawide, macro, depth and front labels are excluded. English and Russian rear-camera labels are recognized; unnamed/unrecognized devices retain the browser-selected source. Device ordering is not used as a portable lens identifier.

The selected track receives a single zoom=1 request only when its advertised zoom range contains 1. Unsupported controls are left alone. The QR-to-AR handoff reuses the selected stream. There is no distance-triggered switching, periodic zoom reset, or change to tracking mathematics.

An exact device that disappears can fall back once on NotFoundError/OverconstrainedError. Permission errors are not retried. Cancellation stops both the provisional stream and a late camera grant.

Browser zoom=1 is not a universal physical 1x field-of-view guarantee. Browsers can expose only a logical camera, localize labels, or omit zoom controls. Fullscreen cover cropping is separate from optical zoom. Physical iPhone 13 Pro testing remains necessary, including close/far motion, QR handoff, portrait/landscape and reopening.

References:
- https://bugs.webkit.org/show_bug.cgi?id=253186
- https://www.w3.org/TR/mediacapture-streams/
