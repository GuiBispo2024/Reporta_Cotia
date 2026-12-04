import { useEffect, useState } from 'react';
import { Image, type ImageProps, type ImageURISource } from 'react-native';
import { useAuth } from '../context/AuthContext';
import { managedImagePath } from '../utils/imageUrl';
type Props = Omit<ImageProps, 'source'> & { uri: string };
function AuthorizedImage({ uri, ...props }: Props) {
  const { user, sessionId, imageSource } = useAuth();
  const key = `${user?.id ?? 'public'}:${sessionId ?? ''}:${uri}`;
  const [loaded, setLoaded] = useState<{ key: string; source: ImageURISource } | null>(null);
  useEffect(() => {
    let active = true;
    void (imageSource ? imageSource(uri) : Promise.resolve({ uri })).then(source => { if (active) setLoaded({ key, source }); })
      .catch(() => { if (active) props.onError?.({ nativeEvent: { error: 'IMAGE_UNAVAILABLE' } } as Parameters<NonNullable<ImageProps['onError']>>[0]); });
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uri, key, imageSource]);
  return <Image {...props} source={loaded?.key === key ? loaded.source : undefined} />;
}
export function ManagedImage(props: Props) {
  if (!managedImagePath(props.uri)) return <Image {...props} source={{ uri: props.uri }} />;
  return <AuthorizedImage {...props} />;
}
