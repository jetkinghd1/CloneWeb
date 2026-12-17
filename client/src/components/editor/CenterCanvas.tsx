// CenterCanvas — Zone 3 of 4-zone fixed viewport (flex-1)
// Draft Overview + Bridge Controls (Architecture D: no in-shell canvas,
// "Open Live Preview" button links to bridge at 127.0.0.1:4173)

import React, { useCallback, type ReactElement } from "react";
import type { CloneForm, ModuleState } from "../../clone-shared";
import type { ExportOptions } from "../../export";
import type { AutoVerificationJobRef } from "../../bridge-transport";
import { buildPreviewHtml } from "../../export";

interface CenterCanvasProps {
  form: CloneForm;
  modules: ModuleState[];
  opts: ExportOptions;
  analysisId: number | null | undefined;
  autoVerifyJob: AutoVerificationJobRef | null | undefined;
  sel: string | null;
  device: "desktop" | "mobile";
  fullscreen: boolean;
  onPatch: (p: Partial<CloneForm>) => void;
  onModulesChange: (m: ModuleState[]) => void;
  onRestore?: (form: CloneForm, modules: ModuleState[]) => void;
  onOpenStoreSettings?: () => void;
  canvasRef: React.RefObject<HTMLDivElement>;
}

const CenterCanvas = React.memo(function CenterCanvas({
  form,
  modules,
  opts,
  analysisId: _analysisId,
  autoVerifyJob: _autoVerifyJob,
  sel: _sel,
  device,
  fullscreen: _fullscreen,
  onPatch: _onPatch,
  onModulesChange: _onModulesChange,
  onRestore: _onRestore,
  onOpenStoreSettings: _onOpenStoreSettings,
  canvasRef,
}: CenterCanvasProps): ReactElement {
  const [previewHtml, setPreviewHtml] = React.useState<string>("");
  const [isBuilding, setIsBuilding] = React.useState(false);
  const [bridgeStatus, setBridgeStatus] = React.useState<"connecting" | "connected" | "disconnected">("disconnected");
  const [lastPreviewUpdate, setLastPreviewUpdate] = React.useState<number>(0);

  // Memoized preview build
  const buildPreview = useCallback(async () => {
    if (isBuilding) return;
    setIsBuilding(true);
    try {
      const html = buildPreviewHtml(form, modules, opts);
      setPreviewHtml(html);
      setLastPreviewUpdate(Date.now());
      setBridgeStatus("connected");
    } catch (e) {
      console.error("[CenterCanvas] Preview build failed:", e);
      setBridgeStatus("disconnected");
    } finally {
      setIsBuilding(false);
    }
  }, [form, modules, opts, isBuilding]);

  // Auto-build on form/modules change
  React.useEffect(() => {
    buildPreview();
  }, [buildPreview]);

  // Open live preview in new tab (Architecture D)
  const openLivePreview = useCallback(() => {
    window.open("http://127.0.0.1:4173", "_blank", "noopener,noreferrer");
  }, []);

  // Canvas container style
  const canvasContainerStyle: React.CSSProperties = {
    flex: 1,
    overflow: "auto",
    background: "#f5f5f5",
    position: "relative",
    minWidth: 0,
    minHeight: 0,
  };

  const iframeStyle: React.CSSProperties = {
    width: device === "mobile" ? "375px" : "100%",
    height: "100%",
    minHeight: "600px",
    border: "none",
    background: "white",
    margin: device === "mobile" ? "0 auto" : 0,
    boxShadow: device === "mobile" ? "0 0 0 1px #e5e7eb" : "none",
  };

  return (
    <div
      className="flex flex-col flex-1 overflow-hidden"
      style={{ minWidth: 0, minHeight: 0 }}
      role="main"
      aria-label="Draft preview"
    >
      {/* Canvas Toolbar */}
      <div className="flex items-center justify-between px-4 py-2 bg-white border-b border-[var(--border)] flex-shrink-0">
        <div className="flex items-center gap-3">
          <h2 className="text-[14px] font-semibold text-[var(--text)]">Draft Preview</h2>
          <span className={`px-2 py-0.5 text-[11px] font-medium rounded-full ${
            bridgeStatus === "connected" ? "bg-[#dcfce7] text-[#166534]" :
            bridgeStatus === "connecting" ? "bg-[#fef3c7] text-[#92400e]" :
            "bg-[#fee2e2] text-[#991b1b]"
          }`}>
            {bridgeStatus === "connected" && "● Live"}
            {bridgeStatus === "connecting" && "◐ Building…"}
            {bridgeStatus === "disconnected" && "○ Disconnected"}
          </span>
        </div>
        <div className="flex items-center gap-2">
          {/* Device indicator */}
          <span className="px-2 py-1 text-[11px] font-mono bg-[var(--surface-alt)] rounded">
            {device === "mobile" ? "375px" : "Desktop"}
          </span>
          {/* Open Live Preview Button (Architecture D) */}
          <button
            onClick={openLivePreview}
            className="px-3 py-1.5 text-[12px] font-medium text-white bg-[var(--accent)] rounded-lg hover:opacity-90 transition-opacity flex items-center gap-1.5"
            title="Open Live Preview at 127.0.0.1:4173 (Architecture D)"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
            </svg>
            Live Preview
          </button>
          {/* Rebuild Preview */}
          <button
            onClick={buildPreview}
            disabled={isBuilding}
            className="px-3 py-1.5 text-[12px] font-medium border border-[var(--border)] rounded-lg hover:bg-[var(--surface-alt)] transition-colors disabled:opacity-50"
            title="Rebuild preview"
          >
            {isBuilding ? "Building…" : "Rebuild"}
          </button>
        </div>
      </div>

      {/* Canvas Area */}
      <div
        ref={canvasRef}
        className="flex-1 overflow-auto relative"
        style={canvasContainerStyle}
      >
        {previewHtml ? (
          <div className="relative">
            {/* Device frame for mobile */}
            {device === "mobile" && (
              <div className="flex justify-center pt-8 pb-16">
                <div
                  className="relative bg-white rounded-[36px] shadow-[0_0_0_1px_#e5e7eb,0_25px_50px_-12px_rgba(0,0,0,0.25)] overflow-hidden"
                  style={{ width: "375px", minHeight: "667px" }}
                >
                  <div
                    className="absolute inset-0 bg-white rounded-[30px] overflow-hidden"
                    style={{ top: "8px", left: "8px", right: "8px", bottom: "8px" }}
                  >
                    <iframe
                      srcDoc={previewHtml}
                      style={iframeStyle}
                      title="Draft preview"
                      sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals"
                    />
                  </div>
                  {/* Mobile device indicators */}
                  <div className="absolute top-4 left-1/2 -translate-x-1/2 w-20 h-1.5 bg-[#1f2937] rounded-full" />
                  <div className="absolute bottom-4 left-1/2 -translate-x-1/2 w-32 h-5 bg-[#1f2937] rounded-full" />
                </div>
              </div>
            )}
            {/* Desktop full-width */}
            {device === "desktop" && (
              <div className="w-full min-h-[600px] bg-white">
                <iframe
                  srcDoc={previewHtml}
                  style={iframeStyle}
                  title="Draft preview"
                  sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals"
                />
              </div>
            )}
          </div>
        ) : (
          <div className="flex items-center justify-center h-full text-[var(--dim)]">
            <div className="text-center">
              <svg className="w-16 h-16 mx-auto mb-4 opacity-50" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M7 21a4 4 0 01-4-4V5a2 2 0 012-2h4a2 2 0 012 2v12a4 4 0 01-4 4zm0 0h12a2 2 0 002-2v-4a2 2 0 00-2-2h-2.343M11 7.343l1.657-1.657a2 2 0 012.828 0l2.829 2.829a2 2 0 010 2.828l-8.486 8.485M7 17h.01" />
              </svg>
              <p className="text-lg font-medium">Draft Preview</p>
              <p className="mt-1">Click "Rebuild" to generate preview</p>
            </div>
          </div>
        )}
      </div>

      {/* Bridge Status Footer */}
      <div className="px-4 py-2 bg-white border-t border-[var(--border)] flex-shrink-0 flex items-center justify-between text-[11px] text-[var(--dim)]">
        <span>
          Last updated: {lastPreviewUpdate ? new Date(lastPreviewUpdate).toLocaleTimeString() : "Never"}
        </span>
        <span>
          Bridge: http://127.0.0.1:4173
        </span>
      </div>
    </div>
  );
});

CenterCanvas.displayName = "CenterCanvas";

export { CenterCanvas };