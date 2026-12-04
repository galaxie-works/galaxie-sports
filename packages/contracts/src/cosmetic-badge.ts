import * as z from 'zod';

/**
 * Moldura e título que aparecem ao lado do Apelido no chat e no Ranking (#1747). Nunca o fundo nem a Vitrine. Vem
 * null quando o torcedor não equipou, escondeu o campo ou é menor (#1107).
 */
export const PublicFrameField = z.string().nullable().optional().meta({
  description:
    'Equipped frame (`frame.cageside`). Chat and Ranking always draw the static version. Null when the fan has none equipped, hid it or is a minor.',
});

export const PublicTitleField = z
  .object({
    id: z.string().meta({ description: 'Title ID (`title.a_game_a_day`).' }),
    name: z.object({ pt: z.string().optional(), es: z.string().optional(), en: z.string().optional() }),
  })
  .nullable()
  .optional()
  .meta({
    description:
      'Equipped title, shown discreetly next to the Nickname. Null when none is equipped, hidden or the fan is a minor.',
  });
