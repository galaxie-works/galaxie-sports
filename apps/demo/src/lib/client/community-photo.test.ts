import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

import { CommunityPhotoError, preparePostPhoto, publicPhotoUrl } from './community-photo';

const TENANT = '0190a0a0-0000-7000-8000-000000000001';

describe('foto do post da equipe (#946)', () => {
  it('recodifica em WebP sem metadados, limita o lado maior e nomeia pelo hash', async () => {
    const jpeg = await sharp({ create: { width: 3000, height: 1000, channels: 3, background: '#0a0' } })
      .jpeg()
      .withMetadata({ exif: { IFD0: { Copyright: 'gps-aqui' } } })
      .toBuffer();
    const p = await preparePostPhoto(TENANT, new Uint8Array(jpeg));
    expect(p.contentType).toBe('image/webp');
    expect(p.key).toBe(`community/${TENANT}/${p.sha256}.webp`);
    const meta = await sharp(p.body).metadata();
    expect(meta.format).toBe('webp');
    expect(meta.width).toBe(2048);
    expect(meta.exif).toBeUndefined();
  });

  it('recusa o que não é JPEG, PNG ou WebP e o arquivo grande demais', async () => {
    await expect(preparePostPhoto(TENANT, new TextEncoder().encode('<svg/>'))).rejects.toBeInstanceOf(
      CommunityPhotoError,
    );
    const gif = await sharp({ create: { width: 10, height: 10, channels: 3, background: '#000' } })
      .gif()
      .toBuffer();
    await expect(preparePostPhoto(TENANT, new Uint8Array(gif))).rejects.toMatchObject({ code: 'photo_type' });
    await expect(preparePostPhoto(TENANT, new Uint8Array(9 * 1024 * 1024))).rejects.toMatchObject({
      code: 'photo_large',
    });
  });

  it('URL pública só com a base dos assets', () => {
    expect(publicPhotoUrl('community/x.webp', { ASSETS_PUBLIC_BASE_URL: 'https://a.example/b/' })).toBe(
      'https://a.example/b/community/x.webp',
    );
    expect(publicPhotoUrl('community/x.webp', {})).toBeNull();
  });
});
