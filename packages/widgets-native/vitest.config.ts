import { defineConfig } from 'vitest/config';

// Os componentes usam só View, Text, Image e Pressable: nos testes o `react-native-web` desenha com o DOM do happy-dom,
// sem o Metro nem um aparelho. O teste no aparelho (celular e Android TV) fica no app de exemplo (#723).
export default defineConfig({
  resolve: { alias: [{ find: /^react-native$/, replacement: 'react-native-web' }] },
  test: {
    environment: 'happy-dom',
    include: ['src/**/*.test.{ts,tsx}'],
  },
});
