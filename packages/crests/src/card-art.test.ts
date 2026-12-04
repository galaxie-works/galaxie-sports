import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { prepareCardArt } from './card-art.js';

const image = (w: number, h: number) =>
  sharp({ create: { width: w, height: h, channels: 3, background: { r: 200, g: 40, b: 90 } } })
    .png()
    .toBuffer();

describe('prepareCardArt (#1838)', () => {
  it('PNG mestre e WebP 600/300/120 em 3:4, com a chave da Carta no storage', async () => {
    const art = await prepareCardArt('common.explorer.competitions.1', await image(768, 1024));
    expect(art.png).toMatchObject({ width: 768, height: 1024 });
    expect(art.png.storage_key).toMatch(
      /^game\/cards\/common\.explorer\.competitions\.1\.[0-9a-f]{12}\.png$/,
    );
    expect(Object.values(art.webp).map((v) => [v.width, v.height])).toEqual([
      [120, 160],
      [300, 400],
      [600, 800],
    ]);
    expect(art.webp['300'].storage_key).toMatch(/\.300\.webp$/);
    expect(art.objects).toHaveLength(4);
    const meta = await sharp(art.objects.find((o) => o.key.endsWith('.120.webp'))!.body).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(['webp', 120, 160]);
  });

  it('mede depois de aplicar a orientação do EXIF: JPEG 1024×768 com orientação 6 é uma Carta 768×1024', async () => {
    const jpeg = await sharp({ create: { width: 1024, height: 768, channels: 3, background: '#336699' } })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer();
    const art = await prepareCardArt('a.b', jpeg);
    expect([art.png.width, art.png.height]).toEqual([768, 1024]);
    const sideways = await sharp(await image(768, 1024))
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer();
    await expect(prepareCardArt('a.b', sideways)).rejects.toThrow(/3:4/);
  });

  it('recusa arte fora de 3:4, pequena ou que não é imagem', async () => {
    await expect(prepareCardArt('a.b', await image(800, 800))).rejects.toThrow(/3:4/);
    await expect(prepareCardArt('a.b', await image(300, 400))).rejects.toThrow(/mínimo 600/);
    await expect(prepareCardArt('a.b', new TextEncoder().encode('oi'))).rejects.toThrow(/não é uma imagem/);
    await expect(prepareCardArt('../x', await image(768, 1024))).rejects.toThrow(/inválida/);
  });
});
