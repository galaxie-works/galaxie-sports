import type { MetadataRoute } from 'next';

/** App atrás de login, de cada cliente: nada para indexar. Também é a checagem de vida da imagem. */
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: '*', disallow: '/' } };
}
