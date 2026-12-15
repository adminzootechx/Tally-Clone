export default {
  rootDir: '.',
  testRegex: /\.(e2e-)?spec\.ts$/.source,
  moduleFileExtensions: ['ts', 'js', 'mjs', 'json'],
  testEnvironment: 'node',
  // Nest 12 ships ESM only; transpile it to CJS for jest.
  transformIgnorePatterns: [/\/node_modules\/(?!(\.pnpm\/)?(@nestjs|unpdf))/.source],
  transform: { [/^.+\.m?[tj]s$/.source]: '@swc/jest' },
  setupFiles: ['<rootDir>/test/env.ts'],
  globalSetup: '<rootDir>/test/global-setup.ts',
};
