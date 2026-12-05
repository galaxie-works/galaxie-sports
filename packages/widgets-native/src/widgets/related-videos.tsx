import { useState } from 'react';
import { Image, Linking, ScrollView, View } from 'react-native';

import {
  VIDEOS_REFRESH_MS,
  durationText,
  fillText,
  relatedVideoMeta,
  relatedVideosLimit,
  safeEmbedUrl,
  safeImage,
  safeLink,
  type GsRelated,
  type GsRelatedItem,
} from '@galaxie/widgets/model';

import { Focusable } from '../focus.js';
import { useGalaxieNative } from '../provider.js';
import { useGalaxieQuery } from '../query.js';
import { EmptyState, ErrorState, LoadingState, T, WidgetFrame, useFormatters } from '../ui.js';

/** Onde tocar o vídeo: o player oficial embutível (quando a plataforma deixa) e o link da página do vídeo. */
export interface RelatedVideoTarget {
  embedUrl: string | null;
  url: string | null;
}

/** As mesmas opções do `RelatedVideos` do web (`WIDGET_OPTIONS.related_videos`), mais as ações do app. */
export interface RelatedVideosProps {
  /** Id do evento na API Galaxie. */
  eventId: string;
  /** Máximo de vídeos (padrão 6). */
  limit?: number | undefined;
  /** `short` (verticais curtos) ou `long`. Padrão: os dois. */
  format?: 'short' | 'long' | undefined;
  /** Tipos separados por vírgula (ex.: `highlights,goal`). Padrão: todos. */
  types?: string | undefined;
  /** Duração no canto da miniatura (padrão: sim). */
  showDuration?: boolean | undefined;
  /** Nome do canal embaixo do título (padrão: sim). */
  showChannel?: boolean | undefined;
  /** Data de publicação (padrão: não). */
  showDate?: boolean | undefined;
  /**
   * O app toca o vídeo no player dele (WebView com o player oficial, o app da plataforma na TV). Sem ela, o widget
   * abre o link do vídeo no aparelho.
   */
  onVideoPress?: ((item: GsRelatedItem, target: RelatedVideoTarget) => void) | undefined;
  /** Foco inicial do controle remoto no primeiro vídeo (TV). */
  autoFocus?: boolean | undefined;
}

/**
 * Vídeos do jogo (melhores momentos, gols, entrevistas, reações) de canais oficiais, de detentores de direitos e da
 * imprensa, no idioma do país. No app, o vídeo toca pela ação do parceiro.
 */
export function RelatedVideos({
  eventId,
  limit = 6,
  format,
  types,
  showDuration = true,
  showChannel = true,
  showDate = false,
  onVideoPress,
  autoFocus = false,
}: RelatedVideosProps) {
  const { texts, market, theme } = useGalaxieNative();
  const fmt = useFormatters();
  const t = texts.videos;
  const max = relatedVideosLimit(limit);
  const query = useGalaxieQuery<GsRelated>(
    eventId ? `/v1/events/${encodeURIComponent(eventId)}/related` : null,
    { limit: max, format, type: types, country: market },
    () => VIDEOS_REFRESH_MS,
  );

  if (!query.data) {
    return (
      <WidgetFrame kind="related_videos" busy={query.loading}>
        <T tone="strong">{t.title}</T>
        {query.loading ? (
          <LoadingState lines={4} />
        ) : (
          <ErrorState error={query.error} onRetry={query.retry} />
        )}
      </WidgetFrame>
    );
  }

  const items = query.data.data.slice(0, max);
  const play = (item: GsRelatedItem) => {
    const target = { embedUrl: safeEmbedUrl(item.embed_url), url: safeLink(item.url) };
    if (onVideoPress) return () => onVideoPress(item, target);
    return target.url ? () => void Linking.openURL(target.url!) : undefined;
  };

  return (
    <WidgetFrame kind="related_videos">
      <T tone="strong">{t.title}</T>
      {items.length === 0 ? (
        <EmptyState>{t.empty}</EmptyState>
      ) : (
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <View style={{ flexDirection: 'row', gap: theme.gap }}>
            {items.map((item, i) => (
              <VideoTile
                key={item.id}
                item={item}
                label={fillText(t.play, { title: item.title })}
                duration={showDuration ? durationText(item.duration_seconds) : null}
                meta={relatedVideoMeta(item, showChannel, showDate, fmt.date)}
                onPress={play(item)}
                autoFocus={autoFocus && i === 0}
              />
            ))}
          </View>
        </ScrollView>
      )}
    </WidgetFrame>
  );
}

function VideoTile({
  item,
  label,
  duration,
  meta,
  onPress,
  autoFocus,
}: {
  item: GsRelatedItem;
  label: string;
  duration: string | null;
  meta: string;
  onPress: (() => void) | undefined;
  autoFocus: boolean;
}) {
  const { theme } = useGalaxieNative();
  const [broken, setBroken] = useState(false);
  const thumb = safeImage(item.thumbnail_url);
  const width = Math.round(theme.fontSize * 13);
  const badge = (text: string, place: 'left' | 'right') => (
    <View
      style={{
        position: 'absolute',
        bottom: 4,
        [place]: 4,
        paddingHorizontal: 4,
        borderRadius: 3,
        backgroundColor: 'rgba(0,0,0,0.75)',
      }}
    >
      <T tone="small" style={{ color: '#ffffff' }}>
        {text}
      </T>
    </View>
  );
  return (
    <Focusable
      onPress={onPress}
      autoFocus={autoFocus}
      label={label}
      testID="gs-video"
      style={{ width, gap: 4 }}
    >
      <View
        style={{
          width: '100%',
          aspectRatio: 16 / 9,
          borderRadius: theme.radius,
          overflow: 'hidden',
          backgroundColor: theme.colors.border,
        }}
      >
        {thumb && !broken ? (
          <Image
            source={{ uri: thumb }}
            accessibilityIgnoresInvertColors
            resizeMode="cover"
            style={{ width: '100%', height: '100%' }}
            onError={() => setBroken(true)}
          />
        ) : null}
        {badge(item.content_type_label, 'left')}
        {duration ? badge(duration, 'right') : null}
      </View>
      <T lines={2}>{item.title}</T>
      {meta ? (
        <T tone="small" lines={1}>
          {meta}
        </T>
      ) : null}
    </Focusable>
  );
}
