import React, { useRef, useCallback } from "react";
import { AppearanceControls } from "./AppearanceControls";
import type { AppSettings } from "../SettingsPage";
import { PreferenceCard, SliderControl, CustomToggle, SegmentedControl } from "./PreferenceCard";

interface LiveThemeStudioProps {
  settings: AppSettings;
  onUpdateSetting: <K extends keyof AppSettings>(
    keyOrUpdates: K | Partial<AppSettings>,
    value?: AppSettings[K],
  ) => void;
}

const MAX_WALLPAPER_WIDTH = 1920;
const MAX_WALLPAPER_HEIGHT = 1080;
const WALLPAPER_QUALITY = 0.8;

/**
 * Compress an image file to a JPEG data URL, capped at 1920x1080.
 * This keeps localStorage usage reasonable (~200-500KB per wallpaper).
 */
function compressImageToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        let { width, height } = img;
        // Scale down if exceeds max dimensions
        if (width > MAX_WALLPAPER_WIDTH || height > MAX_WALLPAPER_HEIGHT) {
          const ratio = Math.min(MAX_WALLPAPER_WIDTH / width, MAX_WALLPAPER_HEIGHT / height);
          width = Math.round(width * ratio);
          height = Math.round(height * ratio);
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          reject(new Error("Canvas context unavailable"));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL("image/jpeg", WALLPAPER_QUALITY);
        resolve(dataUrl);
      };
      img.onerror = () => reject(new Error("Failed to load image"));
      img.src = reader.result as string;
    };
    reader.onerror = () => reject(new Error("Failed to read file"));
    reader.readAsDataURL(file);
  });
}

export function LiveThemeStudio({ settings, onUpdateSetting }: LiveThemeStudioProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleWallpaperSelect = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await compressImageToDataUrl(file);
      onUpdateSetting("backgroundImage", dataUrl);
    } catch (err) {
      console.warn("[Wallpaper] Failed to process image:", err);
    }
    // Reset the input so the same file can be re-selected
    if (fileInputRef.current) fileInputRef.current.value = "";
  }, [onUpdateSetting]);

  const handleRemoveWallpaper = useCallback(() => {
    onUpdateSetting("backgroundImage", "");
    if (fileInputRef.current) fileInputRef.current.value = "";
  }, [onUpdateSetting]);

  return (
    <div className="flex flex-col gap-8">
      <AppearanceControls settings={settings} onUpdateSetting={onUpdateSetting} />

      {/* Custom Theme Colors Panel */}
      {settings.theme === "custom" && (
        <div className="rounded-xl border border-[var(--border-medium)] bg-[var(--bg-secondary)] p-5">
          <h4 className="mb-4 text-xs font-bold uppercase tracking-wider text-[var(--text-primary)]">
            Custom Colors
          </h4>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[var(--text-muted)]">
                Workspace Background Color
              </label>
              <input
                type="color"
                value={settings.customBgPrimary}
                onChange={(e) => onUpdateSetting("customBgPrimary", e.target.value)}
                className="h-9 w-full cursor-pointer rounded-lg border border-[var(--border-medium)] bg-transparent p-1"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[var(--text-muted)]">
                Primary Text Color
              </label>
              <input
                type="color"
                value={settings.customTextPrimary}
                onChange={(e) => onUpdateSetting("customTextPrimary", e.target.value)}
                className="h-9 w-full cursor-pointer rounded-lg border border-[var(--border-medium)] bg-transparent p-1"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[var(--text-muted)]">
                Accent Color
              </label>
              <input
                type="color"
                value={settings.accentColor || "#3b82f6"}
                onChange={(e) => onUpdateSetting("accentColor", e.target.value)}
                className="h-9 w-full cursor-pointer rounded-lg border border-[var(--border-medium)] bg-transparent p-1"
              />
            </div>
          </div>
        </div>
      )}

      {/* ── Background Wallpaper Section ────────────────────────────── */}
      <div>
        <h3 className="mb-3 text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
          Background Wallpaper
        </h3>
        <div className="rounded-xl border border-[var(--border-medium)] bg-[var(--bg-secondary)] p-5">
          {/* Hidden file input */}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            onChange={handleWallpaperSelect}
            className="hidden"
            id="wallpaper-file-input"
          />

          {/* Preview + Actions */}
          <div className="flex items-start gap-5">
            {/* Thumbnail / Placeholder */}
            <div
              className="relative flex h-28 w-48 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-[var(--border-subtle)]"
              style={
                settings.backgroundImage
                  ? {
                      backgroundImage: `url(${settings.backgroundImage})`,
                      backgroundSize: "cover",
                      backgroundPosition: "center",
                    }
                  : { backgroundColor: "var(--bg-tertiary)" }
              }
            >
              {!settings.backgroundImage && (
                <span className="text-[11px] font-medium text-[var(--text-muted)] text-center px-3">
                  No wallpaper set
                </span>
              )}
            </div>

            {/* Actions + Info */}
            <div className="flex flex-1 flex-col gap-3">
              <p className="text-[12px] leading-relaxed text-[var(--text-muted)]">
                Set an image as your workspace background. The wallpaper renders behind all panels with adjustable blur and opacity.
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="h-8 rounded-lg border border-[var(--border-medium)] bg-[var(--bg-tertiary)] px-4 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)]"
                >
                  Choose Image
                </button>
                {settings.backgroundImage && (
                  <button
                    type="button"
                    onClick={handleRemoveWallpaper}
                    className="h-8 rounded-lg border border-[var(--border-medium)] bg-[var(--bg-tertiary)] px-4 text-xs font-semibold text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  >
                    Remove
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Blur & Opacity sliders (only shown when a wallpaper is set) */}
          {settings.backgroundImage && (
            <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <PreferenceCard
                title="Blur Amount"
                description="Apply a gaussian blur to the background image."
              >
                <SliderControl
                  value={settings.backgroundBlur ?? 0}
                  min={0}
                  max={40}
                  step={1}
                  unit="px"
                  onChange={(val) => onUpdateSetting("backgroundBlur", val)}
                />
              </PreferenceCard>

              <PreferenceCard
                title="Wallpaper Opacity"
                description="Controls the visibility of the background wallpaper."
              >
                <SliderControl
                  value={settings.backgroundOpacity ?? 40}
                  min={5}
                  max={100}
                  step={5}
                  unit="%"
                  onChange={(val) => onUpdateSetting("backgroundOpacity", val)}
                />
              </PreferenceCard>
            </div>
          )}
        </div>
      </div>

      {/* Interface Layout Controls */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <PreferenceCard
          title="Display Vertical Ribbon"
          description="Renders the vertical activity launcher on the left workspace edge."
        >
          <CustomToggle
            checked={settings.showRibbon}
            onChange={(v) => onUpdateSetting("showRibbon", v)}
          />
        </PreferenceCard>

        <PreferenceCard
          title="Application Zoom Scale"
          description="Adjusts total desktop window viewport rendering percentage."
        >
          <SliderControl
            value={settings.zoomLevel}
            min={80}
            max={140}
            step={5}
            unit="%"
            onChange={(val) => onUpdateSetting("zoomLevel", val)}
          />
        </PreferenceCard>

        <PreferenceCard
          title="Quick Scroll Font Adjust"
          description="Hold Ctrl + Scroll wheel or pinch trackpad to adjust font size."
        >
          <CustomToggle
            checked={settings.quickFontSizeAdjustment}
            onChange={(v) => onUpdateSetting("quickFontSizeAdjustment", v)}
          />
        </PreferenceCard>

        <PreferenceCard
          title="Window Frame Style"
          description="Toggle native OS window border controls versus frameless title bar."
        >
          <SegmentedControl
            value={settings.windowFrameStyle}
            onChange={(v) => onUpdateSetting("windowFrameStyle", v as AppSettings["windowFrameStyle"])}
            options={[
              { value: "hidden", label: "Frameless" },
              { value: "native", label: "Native Window" },
            ]}
          />
        </PreferenceCard>
      </div>
    </div>
  );
}
