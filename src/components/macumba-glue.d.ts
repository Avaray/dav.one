// Types for the vendored wasm-bindgen glue (macumba-glue.js).
// Replaced by the `macumba` npm package types once it is published.
export interface MacumbaOutput {
  svg: string;
  report: Record<string, unknown>;
}
export function convertMono(
  rgba: Uint8Array,
  width: number,
  height: number,
  config?: Record<string, unknown>,
): MacumbaOutput;
export function convertColor(
  rgba: Uint8Array,
  width: number,
  height: number,
  config?: Record<string, unknown>,
): MacumbaOutput;
export function version(): string;
export function initSync(module: { module: BufferSource }): unknown;
export default function init(input?: {
  module_or_path: BufferSource;
}): Promise<unknown>;
