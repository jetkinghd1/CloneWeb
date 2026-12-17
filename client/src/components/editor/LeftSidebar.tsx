// LeftSidebar — Zone 2 of 4-zone fixed viewport (~270px)
// Nested collapsible tree: Region Group -> Section -> Block -> Sub-block

import React, { useCallback, useMemo, type ReactElement } from "react";
import type { ModuleState } from "../../clone-shared";
import { buildEditorTree, type EditorTreeNode } from "../../clone-shared";

export interface LeftSidebarProps {
  modules: ModuleState[];
  form: any; // CloneForm
  sel: string | null;
  setSel: (s: string | null) => void;
  expanded: ReadonlySet<string>;
  setExpanded: (s: ReadonlySet<string> | ((prev: ReadonlySet<string>) => ReadonlySet<string>)) => void;
  collapsedNodes: ReadonlySet<string>;
  setCollapsedNodes: (s: ReadonlySet<string>) => void;
  sidebarMode: "sections" | "theme" | "apps";
  ctxMenu: {
    x: number;
    y: number;
    nodeId: string;
    blockId?: string;
    moduleId: string;
    label: string;
  } | null;
  setCtxMenu: (m: {
    x: number;
    y: number;
    nodeId: string;
    blockId?: string;
    moduleId: string;
    label: string;
  } | null) => void;
  clipboard: { nodeId: string; label: string } | null;
  setClipboard: (c: { nodeId: string; label: string } | null) => void;
  blockInsert: { targetKey: string; where: "before" | "after" } | null;
  setBlockInsert: (b: { targetKey: string; where: "before" | "after" } | null) => void;
  codeEdit: { nodeId: string; label: string } | null;
  setCodeEdit: (v: { nodeId: string; label: string } | null) => void;
  onModulesChange: (m: ModuleState[]) => void;
  fullscreen: boolean;
}

interface TreeNodeProps {
  node: EditorTreeNode;
  depth?: number;
  selected: boolean;
  onSelect: (id: string) => void;
  onToggleExpand: (id: string) => void;
  onContextMenu: (e: React.MouseEvent, node: EditorTreeNode) => void;
  onCopy: (node: EditorTreeNode) => void;
  onPaste: (node: EditorTreeNode) => void;
  onInsertBlock: (nodeId: string, where: "before" | "after") => void;
  onEditCode: (node: EditorTreeNode) => void;
  onAddBlock: (moduleId: string) => void;
  isExpanded: boolean;
  isCollapsed: boolean;
  clipboard: { nodeId: string; label: string } | null;
}

const TreeNode = React.memo(function TreeNode({
  node,
  depth = 0,
  selected,
  onSelect,
  onToggleExpand,
  onContextMenu,
  onCopy: _onCopy,
  onPaste: _onPaste,
  onInsertBlock: _onInsertBlock,
  onEditCode: _onEditCode,
  onAddBlock,
  isExpanded,
  isCollapsed: _isCollapsed,
  clipboard: _clipboard,
}: TreeNodeProps): ReactElement {
  const indent = depth * 16;
  const hasChildren = (node.children?.length ?? 0) > 0;
  const isModule = node.kind === "module";
  const isBlock = node.kind === "block";

  const handleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    onSelect(node.id);
  };

  const handleDoubleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (isModule) {
      onToggleExpand(node.id);
    }
  };

  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    onContextMenu(e, node);
  };

  // Get icon based on kind
  const getIcon = () => {
    if (isModule) {
      return <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" /></svg>;
    }
    if (isBlock) {
      return <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>;
    }
    return <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" /></svg>;
  };

  return (
    <div
      onClick={handleClick}
      onDoubleClick={handleDoubleClick}
      onContextMenu={handleContextMenu}
      className={`flex items-center gap-1 px-2 py-1.5 rounded-md transition-colors ${
        selected
          ? "bg-[#2563eb] text-white"
          : "text-[var(--text)] hover:bg-[var(--surface-alt)]"
      }`}
      style={{ paddingLeft: `${12 + indent}px` }}
      data-node-id={node.id}
    >
      {hasChildren && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            onToggleExpand(node.id);
          }}
          className="flex-shrink-0 w-5 h-5 flex items-center justify-center text-[var(--dim)] hover:text-[var(--text)]"
          aria-expanded={isExpanded}
          aria-label={isExpanded ? `Collapse ${node.label}` : `Expand ${node.label}`}
        >
          {isExpanded ? (
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 15l7-7 7 7" />
            </svg>
          ) : (
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
            </svg>
          )}
        </button>
      )}

      <span
        className={`flex-1 min-w-0 truncate flex items-center gap-1.5 ${
          isModule ? "font-medium" : isBlock ? "" : "text-[13px]"
        }`}
      >
        {getIcon()}
        <span className="truncate">{node.label}</span>
        {(node as EditorTreeNode & { badge?: string }).badge && (
          <span className="flex-shrink-0 px-1.5 py-0.5 text-[10px] font-medium rounded-full bg-[var(--surface-alt)] text-[var(--dim)]">
            {(node as EditorTreeNode & { badge?: string }).badge}
          </span>
        )}
      </span>

      {isModule && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            onAddBlock(node.id);
          }}
          className="flex-shrink-0 p-1 rounded-md text-[var(--dim)] hover:text-[var(--text)] hover:bg-[var(--surface-alt)] opacity-0 group-hover:opacity-100 transition-opacity"
          aria-label={`Add block to ${node.label}`}
          title="Add block"
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
          </svg>
        </button>
      )}
    </div>
  );
});

interface LeftSidebarContentProps {
  modules: ModuleState[];
  form: any;
  sel: string | null;
  setSel: (s: string | null) => void;
  expanded: ReadonlySet<string>;
  setExpanded: (s: ReadonlySet<string> | ((prev: ReadonlySet<string>) => ReadonlySet<string>)) => void;
  collapsedNodes: ReadonlySet<string>;
  setCollapsedNodes: (s: ReadonlySet<string>) => void;
  sidebarMode: "sections" | "theme" | "apps";
  ctxMenu: any;
  setCtxMenu: any;
  clipboard: any;
  setClipboard: any;
  blockInsert: any;
  setBlockInsert: any;
  codeEdit: any;
  setCodeEdit: any;
  onModulesChange: (m: ModuleState[]) => void;
  fullscreen: boolean;
}

const LeftSidebarContent = React.memo(function LeftSidebarContent({
  modules,
  form,
  sel,
  setSel,
  expanded,
  setExpanded,
  collapsedNodes,
  setCollapsedNodes: _setCollapsedNodes,
  sidebarMode,
  ctxMenu: _ctxMenu,
  setCtxMenu,
  clipboard,
  setClipboard,
  blockInsert: _blockInsert,
  setBlockInsert,
  codeEdit: _codeEdit,
  setCodeEdit,
  onModulesChange: _onModulesChange,
  fullscreen: _fullscreen,
}: LeftSidebarContentProps): ReactElement {
  const tree = useMemo(() => buildEditorTree(form, modules), [form, modules]);

  const handleSelect = useCallback((id: string) => {
    setSel(id);
  }, [setSel]);

  const handleToggleExpand = useCallback((id: string) => {
    setExpanded((prev: ReadonlySet<string>) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next as ReadonlySet<string>;
    });
  }, [setExpanded]);

  const handleContextMenu = useCallback(
    (e: React.MouseEvent, node: EditorTreeNode) => {
      setCtxMenu({
        x: e.clientX,
        y: e.clientY,
        nodeId: node.id,
        moduleId: node.moduleId,
        label: node.label,
      });
    },
    [setCtxMenu]
  );

  const handleCopy = useCallback((node: EditorTreeNode) => {
    setClipboard({ nodeId: node.id, label: node.label });
  }, [setClipboard]);

  const handlePaste = useCallback((_node: EditorTreeNode) => {
    // Paste logic
  }, []);

  const handleInsertBlock = useCallback(
    (nodeId: string, where: "before" | "after") => {
      setBlockInsert({ targetKey: nodeId, where });
    },
    [setBlockInsert]
  );

  const handleEditCode = useCallback((node: EditorTreeNode) => {
    setCodeEdit({ nodeId: node.id, label: node.label });
  }, [setCodeEdit]);

  const handleAddBlock = useCallback((_moduleId: string) => {
    // Add block logic
  }, []);

  if (sidebarMode !== "sections") {
    return (
      <div className="flex-1 overflow-y-auto p-4 text-center text-[var(--dim)]">
        {sidebarMode === "theme" && <p>Theme Settings (coming soon)</p>}
        {sidebarMode === "apps" && <p>App Embeds (coming soon)</p>}
      </div>
    );
  }

  return (
    <nav className="flex-1 overflow-y-auto p-2" aria-label="Section tree">
      {tree.map((node) => (
        <TreeNode
          key={node.id}
          node={node}
          depth={0}
          selected={sel === node.id}
          onSelect={handleSelect}
          onToggleExpand={handleToggleExpand}
          onContextMenu={handleContextMenu}
          onCopy={handleCopy}
          onPaste={handlePaste}
          onInsertBlock={handleInsertBlock}
          onEditCode={handleEditCode}
          onAddBlock={handleAddBlock}
          isExpanded={expanded.has(node.id)}
          isCollapsed={collapsedNodes.has(node.id)}
          clipboard={clipboard}
        />
      ))}
    </nav>
  );
});

export const LeftSidebar = LeftSidebarContent;