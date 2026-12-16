export function isSameSiteBrowserRequest(input: {
  fetchSite: string | null;
  origin: string | null;
}) {
  const fetchSite = (input.fetchSite || '').toLowerCase();
  if (fetchSite === 'same-origin' || fetchSite === 'none') return true;
  if (fetchSite) return false;
  return Boolean(input.origin && input.origin !== 'null');
}

// The published host's request URL is not the address in the browser. A
// same-origin fetch still sends that address as Origin, with a matching Referer.
export function requestPublicOrigin(input: {
  fetchSite: string | null;
  origin: string | null;
  referer: string | null;
  fallbackOrigin: string;
}) {
  const fetchSite = (input.fetchSite || '').toLowerCase();
  if (fetchSite === 'same-origin' || fetchSite === 'none') {
    const origin = httpOrigin(input.origin);
    if (origin && refererOrigin(input.referer) === origin) return origin;
  }
  return input.fallbackOrigin;
}

function httpOrigin(value: string | null) {
  if (!value || value === 'null') return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (url.username || url.password) return null;
    return url.origin;
  } catch {
    return null;
  }
}

function refererOrigin(value: string | null) {
  if (!value) return null;
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}
