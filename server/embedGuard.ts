/**
 * Checks standard HTTP framing headers (`X-Frame-Options` and CSP `frame-ancestors`)
 * to honestly detect when an embed player forbids being framed inside Vega,
 * so the UI can show a clear message instead of a blank white iframe.
 */
export function isFramingBlocked(
  headers: { get(name: string): string | null },
  requestOrigin?: string
): { blocked: boolean; reason?: string } {
  const xfo = (headers.get('x-frame-options') || '').trim().toUpperCase();
  if (xfo === 'DENY' || xfo === 'SAMEORIGIN' || xfo.startsWith('ALLOW-FROM')) {
    return {
      blocked: true,
      reason:
        "This video's host does not allow embedded playback inside Vega. Vega does not bypass site access or framing rules.",
    };
  }

  const csp = headers.get('content-security-policy') || '';
  const match = csp.match(/(?:^|;)\s*frame-ancestors\s+([^;]+)/i);
  if (match?.[1]) {
    const directives = match[1].trim().split(/\s+/).map((d) => d.toLowerCase());
    if (directives.includes('*')) {
      return { blocked: false };
    }
    if (directives.includes("'none'")) {
      return {
        blocked: true,
        reason:
          "This video's host blocks embedded playback everywhere. Vega does not bypass site access rules.",
      };
    }

    const reqOriginLower = (requestOrigin || '').trim().toLowerCase().replace(/\/+$/, '');
    const allowed =
      Boolean(reqOriginLower) &&
      directives.some((entry) => {
        if (entry === "'self'") return false;
        const clean = entry.replace(/\/+$/, '');
        if (clean === reqOriginLower) return true;
        // Support simple wildcard host patterns like https://*.example.com
        if (clean.includes('*.')) {
          try {
            const reqUrl = new URL(reqOriginLower);
            const [schemePart, hostPattern] = clean.split('://');
            if (!hostPattern || `${reqUrl.protocol}` !== `${schemePart}:`) return false;
            const suffix = hostPattern.replace(/^\*\./, '.');
            return reqUrl.hostname.endsWith(suffix);
          } catch {
            return false;
          }
        }
        return false;
      });

    if (!allowed) {
      return {
        blocked: true,
        reason:
          "This video's host restricts embedded playback to its own approved websites. Vega does not bypass site framing restrictions.",
      };
    }
  }

  return { blocked: false };
}
