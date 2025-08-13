// Extract YouTube video ID from many URL formats or raw ID
export function extractVideoId(input) {
  if (!input) return null;
  // Already looks like an 11-char ID
  if (/^[a-zA-Z0-9_-]{11}$/.test(input)) return input;

  try {
    const url = new URL(input);
    const host = url.hostname.replace(/^www\./, '');

    if (host === 'youtu.be') {
      const seg = url.pathname.split('/').filter(Boolean)[0];
      return /^[a-zA-Z0-9_-]{11}$/.test(seg) ? seg : null;
    }

    if (host.endsWith('youtube.com')) {
      const v = url.searchParams.get('v');
      if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v;
      const parts = url.pathname.split('/').filter(Boolean);
      // /embed/VIDEOID
      const embedIdx = parts.indexOf('embed');
      if (embedIdx >= 0 && /^[a-zA-Z0-9_-]{11}$/.test(parts[embedIdx + 1] || '')) return parts[embedIdx + 1];
      // /shorts/VIDEOID
      const shortsIdx = parts.indexOf('shorts');
      if (shortsIdx >= 0 && /^[a-zA-Z0-9_-]{11}$/.test(parts[shortsIdx + 1] || '')) return parts[shortsIdx + 1];
    }
  } catch {
    // not a URL; fall through
  }
  return null;
}

// Latency-adjusted target time (server timestamp based)
export function computeTargetTime(msg) {
  const now = Date.now();
  const serverTs = msg.serverTs || now;
  const base = msg.time || 0;
  const latencySec = Math.max(0, (now - serverTs) / 1000);
  return base + latencySec;
}
