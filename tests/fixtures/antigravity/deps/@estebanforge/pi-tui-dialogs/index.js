// The dialog pieces pi-antigravity-bridge imports. A pi session in a Manager
// pane is headless, so no test opens a dialog: each name only has to exist and
// be callable.
export const DIALOG_OPTIONS = {};

export class DialogMenu {}

export const dialogBlocked = () => false;
export const dialogChoice = async () => undefined;
