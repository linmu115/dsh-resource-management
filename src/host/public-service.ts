import { Service, type Context } from '@deepseek-ai/cordis';
import type { ResourceManagementService } from './service.js';
import type { PackageTransactions } from './package-transactions.js';

/** Public plugin-facing API. Shares the same resource/config service as the existing Web panel. */
export class ResourceManagementHost extends Service {
  readonly apiVersion = 1;
  constructor(ctx: Context, readonly resources: ResourceManagementService, readonly packages: PackageTransactions) {
    super(ctx, 'resourceManagement');
  }
}
declare module '@deepseek-ai/cordis' { interface Context { resourceManagement: ResourceManagementHost } }
