import path from 'node:path';

// The WeChat client sources use extensionless relative ES imports. Node needs
// the extension when loading them directly in tests; this loader only fills
// that gap and leaves every other resolution untouched.
export async function resolve(specifier, context, nextResolve) {
  const isRelative = specifier.startsWith('./') || specifier.startsWith('../');
  if (isRelative && !path.extname(specifier)) {
    return nextResolve(`${specifier}.js`, context);
  }
  return nextResolve(specifier, context);
}
