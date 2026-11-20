export default {
  rootDir: '.',
  testRegex: '.*\.e2e-spec\.ts$',
  moduleFileExtensions: ['ts', 'js', 'json'],
  testEnvironment: 'node',
  // Nest 12 ships ESM only; transpile it to CJS for jest.
  transformIgnorePatterns: ['/node_modules/(?!(\.pnpm/)?@nestjs)'],
  transform: { '^.+\.[tj]s$': '@swc/jest' },
  setupFiles: ['<rootDir>/test/env.ts'],
  globalSetup: '<rootDir>/test/global-setup.ts',
};
