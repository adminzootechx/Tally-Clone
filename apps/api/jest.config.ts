export default {
  rootDir: '.',
  testRegex: /\.(e2e-)?spec\.ts$/.source,
  moduleFileExtensions: ['ts', 'js', 'json'],
  testEnvironment: 'node',
  // Nest 12 ships ESM only; transpile it to CJS for jest.
  transformIgnorePatterns: [/\/node_modules\/(?!(\.pnpm\/)?@nestjs)/.source],
  transform: { [/^.+\.[tj]s$/.source]: '@swc/jest' },
  setupFiles: ['<rootDir>/test/env.ts'],
  globalSetup: '<rootDir>/test/global-setup.ts',
};
