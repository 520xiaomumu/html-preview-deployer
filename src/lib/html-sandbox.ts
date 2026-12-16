// Unique origin: scripts may run, but they are not the app and cannot read its cookies.
export const UPLOADED_HTML_SANDBOX = 'allow-scripts allow-forms allow-popups allow-modals allow-downloads';
export const UPLOADED_HTML_CSP = `sandbox ${UPLOADED_HTML_SANDBOX}`;
