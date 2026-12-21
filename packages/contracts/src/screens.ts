import 'zod-openapi';
import * as z from 'zod';

/**
 * Screen publicada para clientes nativos (#2540, docs/17 §10 etapa 5): o mesmo conteúdo da configuração pública
 * `/s/<id>.json` do embed HTML, pela API e com a chave do cliente. O app desenha o documento com os widgets nativos.
 */

export const ScreenParams = z.object({
  id: z.uuid().meta({ description: 'ID of the Screen published in the Builder.' }),
});

export const PublicScreen = z
  .object({
    id: z.uuid(),
    version: z
      .int()
      .positive()
      .meta({ description: 'Published version number. It goes up on every publish.' }),
    theme: z
      .record(z.string(), z.unknown())
      .nullable()
      .meta({
        description: 'Brand theme chosen in the Screen (Builder theme format); null = the default theme.',
      }),
    ref_kinds: z.record(z.string(), z.string()).meta({
      description: 'Widget type of each saved widget the Screen uses (`widget_ref` blocks), by widget ID.',
    }),
    screen: z.record(z.string(), z.unknown()).meta({
      description:
        'Screen document (`schema`, `context`, `sport`, `locale`, `market`, `blocks` with columns and tabs), the same one the HTML embed draws. ' +
        'Read it with `parseScreen` from `@galaxie/widgets`, which also converts older formats.',
    }),
  })
  .meta({ id: 'PublicScreen' });
export type PublicScreen = z.infer<typeof PublicScreen>;
