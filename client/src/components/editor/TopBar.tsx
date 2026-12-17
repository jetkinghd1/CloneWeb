// TopBar — Zone 1 of 4-zone fixed viewport (~48px)
// Exit/sidebar mode icons (left), template selector (center),
// Desktop/Mobile/Fullscreen toggles, Undo/Redo, Save, Export

import { useCallback } from "react";
import type { CloneForm, ModuleState } from "../../clone-shared";
import type { ExportOptions } from "../../export";
import type { AutoVerificationJobRef } from "../../bridge-transport";

interface TopBarProps {
  form: CloneForm;
  modules: ModuleState[];
  opts: ExportOptions;
  analysisId: number | null | undefined;
  autoVerifyJob: AutoVerificationJobRef | null | undefined;
  sidebarMode: "sections" | "theme" | "apps";
  setSidebarMode: (m: "sections" | "theme" | "apps") => void;
  fullscreen: boolean;
  setFullscreen: (f: boolean) => void;
  device: "desktop" | "mobile";
  setDevice: (d: "desktop" | "mobile") => void;
  onClose: () => void;
  onPatch: (p: Partial<CloneForm>) => void;
  onModulesChange: (m: ModuleState[]) => void;
  onRestore?: (form: CloneForm, modules: ModuleState[]) => void;
  onOpenStoreSettings?: () => void;
  exportMsg: string;
  setExportMsg: (m: string) => void;
  devMode: boolean;
  codeEdit: { nodeId: string; label: string } | null;
  setCodeEdit: (v: { nodeId: string; label: string } | null) => void;
  codeText: string;
  setCodeText: (t: string) => void;
  codeDrafts: Record<string, string>;
  setCodeDrafts: (d: Record<string, string>) => void;
  codeCaret: { ln: number; col: number };
  setCodeCaret: (c: { ln: number; col: number }) => void;
  codeSaved: boolean;
  setCodeSaved: (s: boolean) => void;
  userFiles: { folder: string; name: string }[];
  setUserFiles: (f: { folder: string; name: string }[]) => void;
}

export function TopBar({
  form: _form,
  modules: _modules,
  opts: _opts,
  analysisId: _analysisId,
  autoVerifyJob: _autoVerifyJob,
  sidebarMode,
  setSidebarMode,
  fullscreen,
  setFullscreen,
  device,
  setDevice,
  onClose,
  onPatch: _onPatch,
  onModulesChange: _onModulesChange,
  onRestore: _onRestore,
  onOpenStoreSettings: _onOpenStoreSettings,
  exportMsg: _exportMsg,
  setExportMsg: _setExportMsg,
  devMode,
  codeEdit: _codeEdit,
  setCodeEdit: _setCodeEdit,
  codeText: _codeText,
  setCodeText: _setCodeText,
  codeDrafts: _codeDrafts,
  setCodeDrafts: _setCodeDrafts,
  codeCaret: _codeCaret,
  setCodeCaret: _setCodeCaret,
  codeSaved: _codeSaved,
  setCodeSaved: _setCodeSaved,
  userFiles: _userFiles,
  setUserFiles: _setUserFiles,
}: TopBarProps) {
  // Memoized handlers to prevent re-renders
  const handleSave = useCallback(() => {
    // Save logic here
  }, []);

  const handleExport = useCallback(() => {
    // Export logic here
  }, []);

  const handleUndo = useCallback(() => {
    // Undo logic here
  }, []);

  const handleRedo = useCallback(() => {
    // Redo logic here
  }, []);

  return (
    <header
      className="fixed top-0 left-0 right-0 z-40 h-12 bg-white border-b border-[var(--border)] flex items-center justify-between px-4 gap-4"
      style={{ height: "48px" }}
      role="banner"
    >
      {/* Left: Exit + Sidebar Mode Icons */}
      <div className="flex items-center gap-2 flex-shrink-0">
        <button
          onClick={onClose}
          className="p-2 rounded-lg hover:bg-[var(--surface-alt)] transition-colors"
          aria-label="Exit editor"
          title="Exit"
        >
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
        <div className="flex items-center gap-1 bg-[var(--surface-alt)] rounded-lg p-1" role="group" aria-label="Sidebar mode">
          {(["sections", "theme", "apps"] as const).map((mode) => (
            <button
              key={mode}
              onClick={() => setSidebarMode(mode)}
              className={`p-2 rounded-md transition-colors ${
                sidebarMode === mode
                  ? "bg-[var(--accent)] text-white"
                  : "text-[var(--dim)] hover:bg-[var(--surface)]"
              }`}
              aria-pressed={sidebarMode === mode}
              title={
                mode === "sections"
                  ? "Sections"
                  : mode === "theme"
                  ? "Theme Settings"
                  : "App Embeds"
              }
            >
              {mode === "sections" && (
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
                </svg>
              )}
              {mode === "theme" && (
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 21a4 4 0 01-4-4V5a2 2 0 012-2h4a2 2 0 012 2v12a4 4 0 01-4 4zm0 0h12a2 2 0 002-2v-4a2 2 0 00-2-2h-2.343M11 7.343l1.657-1.657a2 2 0 012.828 0l2.829 2.829a2 2 0 010 2.828l-8.486 8.485M7 17h.01" />
                </svg>
              )}
              {mode === "apps" && (
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 7h6m0 10v-3m-3 3h.01M9 17h.01M9 14h.01M12 14h.01M15 11h.01M12 11h.01M9 11h.01M7 21h10a2 2 0 002-2V5a2 2 0 00-2-2H7a2 2 0 00-2 2v14a2 2 0 002 2z" />
                </svg>
              )}
            </button>
          ))}
        </div>
      </div>

      {/* Center: Template Selector */}
      <div className="flex-1 flex justify-center max-w-md">
        <select
          className="min-w-0 w-full max-w-xs rounded-lg border border-[var(--border)] bg-[var(--surface-alt)] px-3 py-2 text-[14px] text-[var(--text)] focus:border-[var(--accent)] focus:outline-none"
          aria-label="Active template"
        >
          <option value="default">Default Template</option>
          {/* Template options would go here */}
        </select>
      </div>

      {/* Right: Device Toggle + Fullscreen + Undo/Redo + Save + Export */}
      <div className="flex items-center gap-2 flex-shrink-0">
        {/* Device Toggle */}
        <div className="flex items-center gap-1 bg-[var(--surface-alt)] rounded-lg p-1" role="group" aria-label="Device preview">
          {(["desktop", "mobile"] as const).map((d) => (
            <button
              key={d}
              onClick={() => setDevice(d)}
              className={`p-2 rounded-md transition-colors ${
                device === d
                  ? "bg-[var(--accent)] text-white"
                  : "text-[var(--dim)] hover:bg-[var(--surface)]"
              }`}
              aria-pressed={device === d}
              title={d === "desktop" ? "Desktop" : "Mobile (375px)"}
            >
              {d === "desktop" ? (
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
                </svg>
              ) : (
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 18h.01M8 21h8a2 2 0 002-2V5a2 2 0 00-2-2H8a2 2 0 00-2 2v14a2 2 0 002 2z" />
                </svg>
              )}
            </button>
          ))}
        </div>

        {/* Fullscreen Toggle */}
        <button
          onClick={() => setFullscreen(!fullscreen)}
          className={`p-2 rounded-lg transition-colors ${
            fullscreen
              ? "bg-[var(--accent)] text-white"
              : "text-[var(--dim)] hover:bg-[var(--surface-alt)]"
          }`}
          aria-pressed={fullscreen}
          title={fullscreen ? "Exit Fullscreen" : "Fullscreen (hide sidebars)"}
        >
          {fullscreen ? (
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 8V4m0 0h4M4 4l5 5m11-1V4m0 0h-4m4 0l-5 5M4 16v4m0 0h4m-4 0l5-5m11 5l-5-5m5 5v-4m0 4h-4" />
            </svg>
          ) : (
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 8V4m0 0h4M4 4l5 5m11-1V4m0 0h-4m4 0l-5 5M4 16v4m0 0h4m-4 0l5-5m11 5l-5-5m5 5v-4m0 4h-4" />
            </svg>
          )}
        </button>

        {/* Undo/Redo */}
        <div className="flex items-center gap-1 bg-[var(--surface-alt)] rounded-lg p-1" role="group" aria-label="History">
          <button
            onClick={handleUndo}
            className="p-2 rounded-md text-[var(--dim)] hover:bg-[var(--surface)] transition-colors"
            title="Undo (Ctrl+Z)"
            aria-label="Undo"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 10h10a2 2 0 012 2v4a2 2 0 01-2 2h-4M3 10l6 6m-6-6l6-6" />
            </svg>
          </button>
          <button
            onClick={handleRedo}
            className="p-2 rounded-md text-[var(--dim)] hover:bg-[var(--surface)] transition-colors"
            title="Redo (Ctrl+Shift+Z)"
            aria-label="Redo"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 10h-10a2 2 0 00-2 2v4a2 2 0 002 2h4M21 10l-6 6m6-6l-6-6" />
            </svg>
          </button>
        </div>

        {/* Save */}
        <button
          onClick={handleSave}
          className="px-4 py-2 rounded-lg bg-[var(--accent)] text-white text-sm font-semibold hover:opacity-90 transition-opacity"
          title="Save (Ctrl+S)"
        >
          Save
        </button>

        {/* Export */}
        <button
          onClick={handleExport}
          className="px-4 py-2 rounded-lg border border-[var(--border)] bg-white text-[var(--text)] text-sm font-semibold hover:bg-[var(--surface-alt)] transition-colors"
          title="Export .zip"
        >
          Export
        </button>

        {/* Dev Mode Indicator */}
        {devMode && (
          <span className="px-2 py-1 text-[11px] font-mono bg-[#fef3c7] text-[#92400e] rounded">
            DEV
          </span>
        )}
      </div>
    </header>
  );
}