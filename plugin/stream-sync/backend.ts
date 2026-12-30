/**
 * StreamSync plugin entry (glue).
 *
 * The engine was decomposed into sibling modules (pass 4); this file keeps the
 * public surface: `backend` (createBackend definition lives in backend-glue.ts)
 * and `getDebugInfo` (re-exported for menu.ts).
 */
export { backend } from './backend-glue';
export { getDebugInfo } from './backend-glue';
