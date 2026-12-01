// React renderer for icon slots — the counterpart of slotIconHtml in
// icons.ts, producing the same visual result in the app preview: the
// image icon when one is set, otherwise the chosen (or fallback) glyph
// at the slot's width, in the module's treatment (filled vs line).

import { clampIconWidth, iconDef, iconSvgString, type IconSlot } from "./icons";

export function SlotIcon({
  slot,
  color,
  filled,
  fallback,
}: {
  slot: IconSlot;
  color: string;
  filled: boolean;
  fallback: string;
}) {
  const img = slot.iconImage.trim();
  const w = clampIconWidth(slot.iconWidth);
  if (img) {
    // Architecture D (Reset 1B): the shell never renders clone
    // media — an image-icon slot shows a labelled placeholder
    // here; the image itself renders on the bridge canvas and
    // in the export (icons.ts slotIconHtml).
    return (
      <span
        data-icon-image
        data-shell-media-placeholder
        aria-hidden
        style={{
          width: w,
          height: w,
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          flex: "none",
          background: "#232d3d",
          borderRadius: 4,
          fontSize: Math.max(10, Math.floor(w * 0.55)),
        }}
      >
        🖼
      </span>
    );
  }
  // A preserved source glyph ("glyph:<char>") renders as the
  // original character itself — zero silent icon substitution.
  if (slot.icon.startsWith("glyph:")) {
    return (
      <span
        data-icon-glyph
        aria-hidden="true"
        className="inline-flex flex-none items-center justify-center"
        style={{ fontSize: w, lineHeight: 1, color }}
      >
        {slot.icon.slice("glyph:".length)}
      </span>
    );
  }
  const id = iconDef(slot.icon) ? slot.icon : fallback;
  if (!id) return null;
  return (
    <span
      data-icon={id}
      className="inline-flex flex-none items-center justify-center"
      dangerouslySetInnerHTML={{
        __html: iconSvgString(id, { width: w, color, filled }),
      }}
    />
  );
}
