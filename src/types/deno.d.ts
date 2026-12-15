// Minimal Deno globals for the root TypeScript pass. The Edge Function is
// additionally checked with Deno itself in CI against its native declarations.
declare namespace Deno {
  const env: {
    get(name: string): string | undefined;
  };
  function serve(handler: (request: Request) => Response | Promise<Response>): void;
}
