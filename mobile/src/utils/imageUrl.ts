export function resolveImageUrl(value: string, apiBaseUrl: string, development: boolean): string | null {
  try {
    const url = new URL(value, `${apiBaseUrl}/`);
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    // Uploads locais antigos podem ter sido salvos com localhost pelo backend.
    if (development && ['localhost', '127.0.0.1', '10.0.2.2'].includes(url.hostname) && (url.pathname.startsWith('/uploads/') || url.pathname.startsWith('/media/azure/'))) {
      return new URL(`${url.pathname}${url.search}`, `${apiBaseUrl}/`).toString();
    }
    return url.toString();
  } catch { return null; }
}

export function managedImagePath(value: string): string | null {
  try {
    const url = new URL(value, 'https://image-reference.invalid/');
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) return null;
    return /^\/(?:uploads\/[A-Za-z0-9_-]+\.(?:webp|png|jpg|jpeg)|media\/azure\/(?:denuncias|perfis)\/[a-f0-9-]{36}\.webp)$/i.test(url.pathname) ? url.pathname : null;
  } catch { return null; }
}
