// RightInspector — Zone 4 of 4-zone fixed viewport (~290px)
// Compact typography (12px-13px). Dynamically binds to `selectedNodeId`
// using Polaris controls (Segmented Control, Dropdown, Toggle Switch,
// Range Slider + px input, Color Picker, bottom Accordions).

import React, { useCallback, useMemo, type ReactElement } from "react";
import type { CloneForm, ModuleState } from "../../clone-shared";
import { librarySchemaForNode, visibleLibraryGroups, type LibrarySetting, schemaDefaultValues } from "../../schema-library";

interface RightInspectorProps {
  form: CloneForm;
  modules: ModuleState[];
  sel: string | null;
  onPatch: (p: Partial<CloneForm>) => void;
  schemaValues: Record<string, any> | undefined;
  setSchemaValues: React.Dispatch<React.SetStateAction<Record<string, any>>>;
  fullscreen: boolean;
}

const RightInspector = React.memo(function RightInspector({
  form,
  modules: _modules,
  sel,
  onPatch,
  schemaValues = {},
  setSchemaValues,
  fullscreen: _fullscreen,
}: RightInspectorProps): ReactElement {
  // Resolve the node's effective schema
  const nodeSchema = useMemo(() => {
    if (!sel) return null;
    return librarySchemaForNode(sel);
  }, [sel]);

  // Get effective values for the selected node
  const effectiveValues = useMemo(() => {
    if (!sel || !nodeSchema) return {};
    const defaults = schemaDefaultValues(nodeSchema);
    return {
      ...defaults,
      ...(schemaValues[sel] ?? {}),
    };
  }, [sel, nodeSchema, schemaValues]);

  // Handle value change
  const handleChange = useCallback((settingId: string, value: any) => {
    if (!sel) return;
    setSchemaValues((prev: Record<string, any>) => ({
      ...prev,
      [sel]: {
        ...(prev[sel] ?? {}),
        [settingId]: value,
      },
    }));
  }, [sel, setSchemaValues]);

  // Handle form-level patch (for non-schema fields)
  const handleFormPatch = useCallback((patch: Partial<CloneForm>) => {
    onPatch(patch);
  }, [onPatch]);

  if (!sel) {
    return (
      <div className="flex-1 overflow-y-auto p-6 text-center text-[var(--dim)]">
        <svg className="w-16 h-16 mx-auto mb-4 opacity-30" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
        </svg>
        <p className="text-[13px] font-medium">No selection</p>
        <p className="mt-1 text-[12px]">Click a module, block, or element in the left tree or canvas to inspect</p>
      </div>
    );
  }

  // Determine which settings to show based on node type
  const settingsToShow = useMemo(() => {
    if (!nodeSchema) return [];

    // Get visible groups for this schema
    const groups = visibleLibraryGroups(nodeSchema, effectiveValues);

    // Flatten settings from groups
    const settings: InspectorSetting[] = [];
    for (const group of groups) {
      const groupLabel = group.header?.label ?? group.header?.content ?? "Settings";
      for (const setting of group.settings) {
        // Check visibility condition
        if (setting.visibleIf) {
          // Simple eval for visibility (in production, use a proper expression evaluator)
          try {
            const visible = new Function("values", `return ${setting.visibleIf}`)(effectiveValues);
            if (!visible) continue;
          } catch {
            // If eval fails, show by default
          }
        }
        // Convert LibrarySetting to InspectorSetting
        settings.push({
          ...setting,
          groupLabel,
          placeholder: setting.info ?? null,
        } as InspectorSetting);
      }
    }
    return settings;
  }, [nodeSchema, effectiveValues]);

  if (settingsToShow.length === 0) {
    return (
      <div className="flex-1 overflow-y-auto p-6 text-center text-[var(--dim)]">
        <p className="text-[13px] font-medium">No settings for this element</p>
        <p className="mt-1 text-[12px]">Selected: {sel}</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col flex-1 overflow-hidden bg-white">
      {/* Inspector Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border)] flex-shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          {/* Selection breadcrumb */}
          <span className="text-[12px] font-medium text-[var(--text)] truncate block">
            {sel.split(":").pop() ?? sel}
          </span>
          <span className="px-1.5 py-0.5 text-[10px] font-medium rounded bg-[var(--surface-alt)] text-[var(--dim)]">
            {nodeSchema?.kind ?? "element"}
          </span>
        </div>
        <button
          className="p-1.5 rounded text-[var(--dim)] hover:text-[var(--text)] hover:bg-[var(--surface-alt)]"
          title="More options"
        >
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 5v.01M12 12v.01M12 19v.01M12 6a1 1 0 110-2 1 1 0 010 2zm0 7a1 1 0 110-2 1 1 0 010 2zm0 7a1 1 0 110-2 1 1 0 010 2z" />
          </svg>
        </button>
      </div>

      {/* Settings Content */}
      <div className="flex-1 overflow-y-auto p-3 space-y-4" style={{ minHeight: 0 }}>
        {settingsToShow.map((setting) => (
          <InspectorControl
            key={setting.id ?? `setting-${Math.random()}`}
            setting={setting}
            value={effectiveValues[setting.id ?? ""]}
            onChange={(v) => handleChange(setting.id ?? "", v)}
            form={form}
            handleFormPatch={handleFormPatch}
          />
        ))}
      </div>
    </div>
  );
});

RightInspector.displayName = "RightInspector";

export { RightInspector };

// Individual control renderer
interface InspectorSetting extends LibrarySetting {
  groupLabel: string;
  placeholder?: string | null;
}

interface InspectorControlProps {
  setting: InspectorSetting;
  value: any;
  onChange: (v: any) => void;
  form: CloneForm;
  handleFormPatch: (p: Partial<CloneForm>) => void;
}

function InspectorControl({ setting, value, onChange, form: _form, handleFormPatch }: InspectorControlProps): ReactElement {
  const ControlComponent = controlForSettingType(setting.type);
  const id = `inspector-${setting.id}`;

  // For controls that need form-level patches (legacy fields)
  const handleLegacyChange = useCallback((v: any) => {
    // Map schema setting to form field
    const formFieldMap: Record<string, keyof CloneForm> = {
      // Add mappings as needed
    };
    const field = setting.id ? formFieldMap[setting.id] : undefined;
    if (field) {
      handleFormPatch({ [field]: v } as Partial<CloneForm>);
    }
    onChange(v);
  }, [setting.id, onChange, handleFormPatch]);

  return (
    <div className="space-y-1.5">
      {setting.label && (
        <label htmlFor={id} className="block text-[11px] font-semibold text-[var(--dim)] mb-1">
          {setting.label}
          {setting.info && (
            <span className="ml-1.5 text-[10px] font-normal text-[var(--dim)] opacity-70">
              ({setting.info})
            </span>
          )}
        </label>
      )}
      <ControlComponent
        id={id}
        value={value ?? ""}
        onChange={handleLegacyChange}
        options={setting.options}
        placeholder={setting.placeholder}
        min={setting.min}
        max={setting.max}
        step={setting.step}
      />
    </div>
  );
}

// Polaris-style control components
function TextControl({ id, value, onChange, placeholder }: any) {
  return (
    <input
      id={id}
      type="text"
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-alt)] px-3 py-2 text-[13px] text-[var(--text)] placeholder:text-[#5b6672] focus:border-[var(--accent)] focus:outline-none"
    />
  );
}

function TextareaControl({ id, value, onChange, placeholder }: any) {
  return (
    <textarea
      id={id}
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      rows={3}
      className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-alt)] px-3 py-2 text-[13px] text-[var(--text)] placeholder:text-[#5b6672] focus:border-[var(--accent)] focus:outline-none resize-y"
    />
  );
}

function NumberControl({ id, value, onChange, min, max, step }: any) {
  return (
    <div className="flex items-center gap-2">
      <input
        id={id}
        type="number"
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value === "" ? "" : Number(e.target.value))}
        min={min}
        max={max}
        step={step}
        className="w-24 rounded-lg border border-[var(--border)] bg-[var(--surface-alt)] px-3 py-2 text-[13px] text-[var(--text)] focus:border-[var(--accent)] focus:outline-none"
      />
      <input
        type="range"
        min={min ?? 0}
        max={max ?? 100}
        step={step ?? 1}
        value={value ?? min ?? 0}
        onChange={(e) => onChange(Number(e.target.value))}
        className="flex-1 h-4 accent-[var(--accent)]"
      />
      <span className="text-[12px] text-[var(--dim)] w-16 text-right">
        {value ?? min ?? 0}
      </span>
    </div>
  );
}

function SelectControl({ id, value, onChange, options }: any) {
  return (
    <select
      id={id}
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value)}
      className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-alt)] px-3 py-2 text-[13px] text-[var(--text)] focus:border-[var(--accent)] focus:outline-none"
    >
      {options?.map((opt: any) => (
        <option key={opt.value} value={opt.value}>
          {opt.label}
        </option>
      ))}
    </select>
  );
}

function ToggleControl({ id, value, onChange }: any) {
  return (
    <label className="inline-flex items-center gap-2 cursor-pointer">
      <input
        id={id}
        type="checkbox"
        checked={!!value}
        onChange={(e) => onChange(e.target.checked)}
        className="w-4 h-4 rounded border-[var(--border)] text-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)] focus:ring-offset-2"
      />
      <span className="text-[13px] text-[var(--text)]">{value ? "On" : "Off"}</span>
    </label>
  );
}

function ColorControl({ id, value, onChange }: any) {
  return (
    <div className="flex items-center gap-2">
      <input
        id={id}
        type="color"
        value={value ?? "#000000"}
        onChange={(e) => onChange(e.target.value)}
        className="w-8 h-8 rounded border border-[var(--border)] cursor-pointer"
      />
      <input
        type="text"
        value={value ?? "#000000"}
        onChange={(e) => onChange(e.target.value)}
        className="flex-1 rounded-lg border border-[var(--border)] bg-[var(--surface-alt)] px-3 py-2 text-[13px] text-[var(--text)] font-mono focus:border-[var(--accent)] focus:outline-none"
      />
    </div>
  );
}

function RangeControl({ id, value, onChange, min, max, step }: any) {
  return (
    <div className="flex items-center gap-2">
      <input
        type="range"
        id={id}
        min={min ?? 0}
        max={max ?? 100}
        step={step ?? 1}
        value={value ?? min ?? 0}
        onChange={(e) => onChange(Number(e.target.value))}
        className="flex-1 h-4 accent-[var(--accent)]"
      />
      <input
        type="number"
        value={value ?? min ?? 0}
        onChange={(e) => onChange(e.target.value === "" ? "" : Number(e.target.value))}
        min={min}
        max={max}
        step={step}
        className="w-20 rounded-lg border border-[var(--border)] bg-[var(--surface-alt)] px-2 py-1.5 text-[12px] text-[var(--text)] focus:border-[var(--accent)] focus:outline-none"
      />
    </div>
  );
}

function ImageControl({ id, value, onChange }: any) {
  return (
    <div className="space-y-2">
      {value && (
        <img src={value} alt="Preview" className="max-w-full h-32 object-contain rounded border border-[var(--border)]" />
      )}
      <input
        id={id}
        type="text"
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Image URL or click to upload"
        className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-alt)] px-3 py-2 text-[13px] text-[var(--text)] placeholder:text-[#5b6672] focus:border-[var(--accent)] focus:outline-none"
      />
    </div>
  );
}

function TableControl({ id, value, onChange }: any) {
  return (
    <textarea
      id={id}
      value={JSON.stringify(value ?? [], null, 2)}
      onChange={(e) => {
        try {
          onChange(JSON.parse(e.target.value));
        } catch {
          // Invalid JSON, keep as string
        }
      }}
      rows={6}
      className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-alt)] px-3 py-2 text-[12px] font-mono text-[var(--text)] placeholder:text-[#5b6672] focus:border-[var(--accent)] focus:outline-none"
      placeholder="JSON array of objects"
    />
  );
}

// Map setting type to control component
function controlForSettingType(type: string) {
  switch (type) {
    case "text": return TextControl;
    case "textarea": return TextareaControl;
    case "number": return NumberControl;
    case "range": return RangeControl;
    case "color": return ColorControl;
    case "select": return SelectControl;
    case "toggle": return ToggleControl;
    case "image": return ImageControl;
    case "table": return TableControl;
    default: return TextControl;
  }
}