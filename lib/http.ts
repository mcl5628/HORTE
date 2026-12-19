export class ApiError extends Error { constructor(message: string, public status = 400) { super(message); } }
export function response(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
}
export function failure(error: unknown) {
  const message = error instanceof Error ? error.message : 'Something went wrong. Please try again.';
  return response({ error: message }, error instanceof ApiError ? error.status : 400);
}
export function checkOrigin(request: Request) {
  const origin = request.headers.get('origin');
  const deny = () => { throw new ApiError('This request must come from the estate application.', 403); };
  if (request.headers.get('sec-fetch-site') === 'cross-site') deny();
  const url = new URL(request.url), host = request.headers.get('host');
  let expectedOrigin = url.origin;
  if (host !== null) {
    // Next may reconstruct request.url with its listening hostname (localhost
    // or 0.0.0.0). Host identifies the address actually used by this browser.
    // Do not trust forwarded-host headers or accept a list/wildcard of origins.
    if (!host || /[\s,\/\\?#@]/.test(host)) deny();
    try { expectedOrigin = new URL(`${url.protocol}//${host}`).origin; }
    catch { deny(); }
  }
  if (origin && origin !== expectedOrigin) deny();
}
