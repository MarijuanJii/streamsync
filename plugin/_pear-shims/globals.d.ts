/**
 * Minimal stand-in for Node's `process` global during standalone `tsc --noEmit`
 * checks (the repo ships no @types/node and tsconfig sets `types: []`). Pear
 * Desktop supplies the real one at runtime.
 */
declare const process: {
  argv: string[];
};
