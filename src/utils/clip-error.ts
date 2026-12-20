// Errors from a site adapter are written for the user and must reach the popup
// as they are. Other failures are treated as a stale content script and retried.
const SITE_ERROR = /^(?:飞书|X )剪藏：/;

export function isSiteClipError(error: unknown): error is Error {
	return error instanceof Error && SITE_ERROR.test(error.message);
}
