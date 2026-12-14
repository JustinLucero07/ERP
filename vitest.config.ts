import { fileURLToPath } from 'node:url';
import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

// Tests run against TypeScript sources of the workspace packages (no build needed).
const alias = [
  { find: /^@erp\/kernel$/, replacement: r('./packages/kernel/src/index.ts') },
  { find: /^@erp\/module-sdk$/, replacement: r('./packages/module-sdk/src/index.ts') },
  { find: /^@erp\/core$/, replacement: r('./core/src/index.ts') },
  { find: /^@erp\/localization-ec$/, replacement: r('./localization/ec/src/index.ts') },
  { find: /^@erp\/inventory\/contracts$/, replacement: r('./modules/inventory/src/contracts/index.ts') },
  { find: /^@erp\/inventory$/, replacement: r('./modules/inventory/src/index.ts') },
  { find: /^@erp\/manufacturing\/contracts$/, replacement: r('./verticals/manufacturing/src/contracts/index.ts') },
  { find: /^@erp\/manufacturing$/, replacement: r('./verticals/manufacturing/src/index.ts') },
  { find: /^@erp\/field-services\/contracts$/, replacement: r('./verticals/field-services/src/contracts/index.ts') },
  { find: /^@erp\/field-services$/, replacement: r('./verticals/field-services/src/index.ts') },
  { find: /^@erp\/reporting\/contracts$/, replacement: r('./modules/reporting/src/contracts/index.ts') },
  { find: /^@erp\/reporting$/, replacement: r('./modules/reporting/src/index.ts') },
  { find: /^@erp\/assistant$/, replacement: r('./modules/assistant/src/index.ts') },
  { find: /^@erp\/optics\/contracts$/, replacement: r('./verticals/optics/src/contracts/index.ts') },
  { find: /^@erp\/optics$/, replacement: r('./verticals/optics/src/index.ts') },
  { find: /^@erp\/real-estate\/contracts$/, replacement: r('./verticals/real-estate/src/contracts/index.ts') },
  { find: /^@erp\/real-estate$/, replacement: r('./verticals/real-estate/src/index.ts') },
  { find: /^@erp\/distribution\/contracts$/, replacement: r('./verticals/distribution/src/contracts/index.ts') },
  { find: /^@erp\/distribution$/, replacement: r('./verticals/distribution/src/index.ts') },
  { find: /^@erp\/payroll\/contracts$/, replacement: r('./modules/payroll/src/contracts/index.ts') },
  { find: /^@erp\/payroll$/, replacement: r('./modules/payroll/src/index.ts') },
  { find: /^@erp\/banking\/contracts$/, replacement: r('./modules/banking/src/contracts/index.ts') },
  { find: /^@erp\/banking$/, replacement: r('./modules/banking/src/index.ts') },
  { find: /^@erp\/accounting\/contracts$/, replacement: r('./modules/accounting/src/contracts/index.ts') },
  { find: /^@erp\/accounting$/, replacement: r('./modules/accounting/src/index.ts') },
  { find: /^@erp\/sales\/contracts$/, replacement: r('./modules/sales/src/contracts/index.ts') },
  { find: /^@erp\/sales$/, replacement: r('./modules/sales/src/index.ts') },
  { find: /^@erp\/purchasing\/contracts$/, replacement: r('./modules/purchasing/src/contracts/index.ts') },
  { find: /^@erp\/purchasing$/, replacement: r('./modules/purchasing/src/index.ts') },
  { find: /^@erp\/api\/installed-modules$/, replacement: r('./apps/api/src/installed-modules.ts') },
];

export default defineConfig({
  plugins: [
    swc.vite({
      swcrc: false,
      configFile: false,
      jsc: {
        parser: { syntax: 'typescript', decorators: true },
        transform: { legacyDecorator: true, decoratorMetadata: true, useDefineForClassFields: false },
        target: 'es2023',
        keepClassNames: true,
      },
      module: { type: 'es6' },
    }),
  ],
  resolve: { alias },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['{packages,core,modules,verticals,localization,apps}/**/src/**/*.test.ts'],
          exclude: ['**/*.int.test.ts', '**/node_modules/**', '**/dist/**'],
        },
      },
      {
        extends: true,
        test: {
          name: 'integration',
          include: ['tests/integration/**/*.int.test.ts'],
          globalSetup: ['tests/integration/global-setup.ts'],
          testTimeout: 60_000,
          hookTimeout: 180_000,
          fileParallelism: false,
        },
      },
    ],
  },
});
