/** unpdf ships types this project's module resolution can't find; only what statement-file.ts uses. */
declare module 'unpdf' {
  interface Page { getViewport(o: { scale: number }): { height: number }; getTextContent(): Promise<{ items: ({ str: string; transform: number[]; width: number } | { type: string })[] }> }
  export function getDocumentProxy(data: Uint8Array, options?: { password?: string }): Promise<{ numPages: number; getPage(n: number): Promise<Page> }>;
}
