export default {
  rootDir: '.',
  testRegex: /\.spec\.ts$/.source,
  moduleFileExtensions: ['ts', 'js', 'json'],
  testEnvironment: 'node',
  transform: { [/^.+\.[tj]s$/.source]: '@swc/jest' },
};
