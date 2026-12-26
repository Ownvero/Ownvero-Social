/** Where the browser is sent for files in object storage. */
function objectStorageOrigin(): string {
  const endpoint = process.env.S3_ENDPOINT?.trim();
  if (endpoint) {
    const { protocol, host } = new URL(endpoint);
    // The bucket is either in the path or in front of the host name.
    return `${protocol}//${host} ${protocol}//*.${host}`;
  }
  return process.env.S3_BUCKET?.trim() ? 'https://*.amazonaws.com' : '';
}

/**
 * Only scripts this server put on the page itself may run, so text or a file from a user that ends up on a
 * page cannot run anything. Pictures may come from any https address, because profile pictures do.
 */
export function contentSecurityPolicy(nonce: string, dev = process.env.NODE_ENV !== 'production'): string {
  const storage = objectStorageOrigin();
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}`,
    // React writes style attributes, which cannot carry a nonce.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data: https:",
    `media-src 'self' blob: ${storage}`.trim(),
    `connect-src 'self' blob: ${storage}${dev ? ' ws:' : ''}`.trim(),
    "font-src 'self' data:",
    "object-src 'none'",
    "frame-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
}
