export function managedImagePath(value) {
  try {
    const url = new URL(value, 'https://image-reference.invalid/');
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) return null;
    return /^\/(?:uploads\/[A-Za-z0-9_-]+\.(?:webp|png|jpg|jpeg)|media\/azure\/(?:denuncias|perfis)\/[a-f0-9-]{36}\.webp)$/i.test(url.pathname) ? url.pathname : null;
  } catch { return null; }
}
