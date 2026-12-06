// Public API of the ProtectedRuleManager module.
// Used by any chinese-conversion-style tool that needs OpenCC protectedDict management
// (chinese-conversion, novel-processor, etc.).
// ProtectedRuleDrawer pulls in AntD Table/Tabs/Modal; import it via next/dynamic at callers.
export { default as ProtectedRulePanel } from "./ProtectedRulePanel";
export type { ProtectedRule } from "./types";
export { effectiveCount } from "./ruleAnalysis";
export { useProtectedRules } from "./useProtectedRules";
export { createProtectedConverter } from "./createProtectedConverter";
