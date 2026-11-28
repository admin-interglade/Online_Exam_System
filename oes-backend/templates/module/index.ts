import type { AppModule } from '../module.types.js';
import { __nameCamel__Controller } from './__name__.controller.js';

/** Public surface of the module. Register it in src/modules/index.ts. */
export const __nameCamel__Module: AppModule = {
  name: '__name__',
  prefix: '/__name__',
  routes: __nameCamel__Controller,
};
