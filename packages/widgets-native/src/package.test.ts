// @vitest-environment node
// O pacote vai para o npm público, mas o @galaxie/widgets é privado: o build embute só o `@galaxie/widgets/model`
// (scripts/vendor-model.mjs). Qualquer outro import de pacote @galaxie/ fora dos testes quebraria a instalação.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('..', import.meta.url));
const src = join(root, 'src');
const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });

describe('pacote publicado', () => {
  it('só importa do @galaxie/widgets o model, que o build embute', () => {
    const files = walk(src).filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$|test-setup/.test(f));
    const bad = files.flatMap((file) =>
      [...readFileSync(file, 'utf8').matchAll(/from\s*['"](@galaxie\/[^'"]+)['"]/g)]
        .map((m) => m[1])
        .filter((spec) => spec !== '@galaxie/widgets/model')
        .map((spec) => `${relative(root, file)}: ${spec}`),
    );
    expect(bad).toEqual([]);
  });

  it('não é privado, não tem dependência de runtime e aponta a licença proprietária', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    expect(pkg.private).toBeUndefined();
    expect(pkg.dependencies ?? {}).toEqual({});
    expect(pkg.license).toBe('SEE LICENSE IN LICENSE.md');
    expect(pkg.files).toEqual(['dist', 'LICENSE.md', 'CHANGELOG.md', 'README.md']);
    expect(Object.keys(pkg.peerDependencies)).toEqual(['react', 'react-native']);
    const changelog = readFileSync(join(root, 'CHANGELOG.md'), 'utf8');
    expect(changelog).toContain(`## ${pkg.version}`);
  });
});
