// The AskAntigravity pieces pi-antigravity-bridge imports. The bridge tests
// keep the delegation tool off (askTool false), so these names only have to
// exist for the module to load; none is called.
export const AGENT_REVIEW_GUARD = "";
export const PLAN_HEADLESS_GUARD = "";
export const UNTRUSTED_BANNER = "";

export class BackgroundRunRegistry {
	dispose() {
		return [];
	}
}

export const backgroundFlagText = () => "";
export const buildAgyArgs = () => [];
export const buildFinalPrompt = () => "";
export const buildTimeBudgetNotice = () => "";
export const createStopHandler = () => () => {};
export const createWakeSender = () => () => {};
export const MAX_TIMEOUT_MINUTES = 60;
export const CONVERSATIONS_DIR = "";
export const CONV_ID_RE = /^[A-Za-z0-9-]+$/;
export const filterHiddenModels = (models) => models;
export const mergeCatalog = (catalog) => catalog;
export const newConversationId = () => "test-conversation";
export const parseModelLine = () => undefined;
export const resolveAgyModel = () => undefined;
export const snapshotConversations = () => ({});
export const summarizePrompt = (prompt) => prompt;
