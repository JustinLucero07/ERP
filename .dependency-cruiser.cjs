/**
 * Module boundaries (see docs/architecture/02-repo-structure.md). Run: pnpm lint:boundaries
 */
module.exports = {
  forbidden: [
    {
      name: 'core-is-generic',
      comment: 'core must not know any module, vertical, localization or integration',
      severity: 'error',
      from: { path: '^core/' },
      to: { path: '^(modules|verticals|localization|integrations)/' },
    },
    {
      name: 'only-public-api-of-core',
      comment: 'packages use @erp/core through its public index, never its internals',
      severity: 'error',
      from: { path: '^(modules|verticals|localization|integrations|apps)/' },
      to: { path: '^core/src/(?!index\\.ts$)' },
    },
    {
      name: 'modules-talk-through-contracts',
      comment: 'a module may only import the contracts of another module',
      severity: 'error',
      from: { path: '^(modules|verticals)/([^/]+)/' },
      to: { path: '^(modules|verticals)/([^/]+)/src/(?!contracts/)', pathNot: '^$1/$2/' },
    },
    {
      name: 'localizations-use-module-contracts',
      comment: 'a localization reacts to module events and snapshots only through their contracts',
      severity: 'error',
      from: { path: '^localization/' },
      to: { path: '^(modules|verticals)/([^/]+)/src/(?!contracts/)' },
    },
    {
      name: 'nobody-imports-localizations',
      comment: 'localizations implement ports; modules never import them',
      severity: 'error',
      from: { path: '^(core|modules|verticals)/' },
      to: { path: '^localization/' },
    },
    {
      name: 'domain-is-pure',
      comment: 'domain/ code has no framework or database dependencies',
      severity: 'error',
      from: { path: '/src/domain/' },
      to: { path: 'node_modules/(@nestjs|drizzle-orm|pg|bullmq)/' },
    },
    { name: 'no-circular', severity: 'error', from: {}, to: { circular: true, pathNot: '\\.test\\.ts$' } },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '(node_modules|dist|\\.next)/' },
    tsConfig: { fileName: 'tsconfig.base.json' },
    tsPreCompilationDeps: true,
    enhancedResolveOptions: { conditionNames: ['source', 'import', 'default'], exportsFields: ['exports'], extensions: ['.ts', '.tsx', '.js'] },
  },
};
