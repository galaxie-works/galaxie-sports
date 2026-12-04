import 'zod-openapi';
import * as z from 'zod';

const HexColor = z.string().regex(/^#[0-9a-f]{6}$/);

/** Gradiente sugerido a partir da cor primária (mesmo ângulo do token de design). */
export function teamGradient(primary: string): string {
  return `linear-gradient(9deg, #000 0%, ${primary} 100%)`;
}

export const TeamColors = z
  .object({
    primary: HexColor.meta({ description: 'Dominant color of the crest.', example: '#006937' }),
    secondary: HexColor.nullable().meta({
      description:
        'Second color of the crest, with a hue distinct from the primary; null when there is none.',
      example: null,
    }),
    monochrome: z.boolean().meta({
      description:
        'Black/white/gray crest: `primary` is a neutral dark gray (#3a3a3a) so the gradient stays ' +
        'readable.',
      example: false,
    }),
    gradient: z.string().meta({
      description: 'Ready-to-use CSS for backgrounds: `linear-gradient(9deg, #000 0%, <primary> 100%)`.',
      example: 'linear-gradient(9deg, #000 0%, #006937 100%)',
    }),
  })
  .meta({
    id: 'TeamColors',
    description: 'Team colors extracted from the crest and the suggested gradient for the visual identity.',
  });
export type TeamColors = z.infer<typeof TeamColors>;
