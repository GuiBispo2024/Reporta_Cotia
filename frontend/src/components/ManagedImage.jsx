import { useEffect, useState, useSyncExternalStore } from 'react';
import api from '../api/api';
import { getSession, subscribeSession } from '../services/sessionManager';
import { managedImagePath } from '../utils/managedImagePath';
export default function ManagedImage({ src, ...props }) {
  const session = useSyncExternalStore(subscribeSession, getSession, getSession);
  const path = managedImagePath(src);
  const key = `${session?.sessionId || 'public'}:${src}`;
  const [loaded, setLoaded] = useState(null);
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController(); let objectUrl;
    void api.get(path, { responseType: 'blob', signal: controller.signal, headers: { Accept: 'image/*' } }).then(({ data }) => {
      if (controller.signal.aborted) return;
      objectUrl = URL.createObjectURL(data); setLoaded({ key, objectUrl });
    }).catch(() => { if (!controller.signal.aborted) props.onError?.(); });
    return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
    // onError may be an inline callback; it must not restart image downloads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, key]);
  return <img {...props} alt={props.alt || ''} src={path ? loaded?.key === key ? loaded.objectUrl : undefined : src} />;
}
