/**
 * Explain a dynamic-linker "GLIBC_x.y not found" error.
 * Returns an empty string when `output` contains no such error.
 */
export function glibcHint(output: string): string {
  if (!/version [`'"]?GLIBC(?:XX)?_[\d.]+['"]? not found/.test(output)) return '';
  return (
    'The FalkorDB/Valkey binaries need a newer C/C++ runtime than this system provides.\n' +
    'The bundled Linux binaries require glibc 2.38 or later, e.g. Debian 13 or Ubuntu 24.04.\n' +
    'In Docker, use a Debian 13 image such as node:22-trixie.'
  );
}
