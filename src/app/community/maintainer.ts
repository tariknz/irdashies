import { createServer } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';

// Only called for an explicitly selected staging project in an unpackaged build.
// Exchange a one-time code on loopback. Persist only the Supabase session.
export async function githubLogin(
  base: string,
  open: (url: string) => Promise<void>
) {
  const verifier = randomBytes(48).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const redirect = 'http://127.0.0.1:54839/community';
  const target = new URL(base + '/auth/v1/authorize');
  target.search = new URLSearchParams({
    provider: 'github',
    redirect_to: redirect,
    code_challenge: challenge,
    code_challenge_method: 's256',
  }).toString();
  return new Promise<{ auth_code: string; code_verifier: string }>(
    (resolve, reject) => {
      const server = createServer((req, res) => {
        if (!req.url?.startsWith('/community?')) {
          res.writeHead(400).end();
          return;
        }
        const url = new URL(req.url, redirect);
        const code = url.searchParams.get('code');
        if (
          req.method !== 'GET' ||
          req.headers.host !== '127.0.0.1:54839' ||
          url.pathname !== '/community' ||
          !code ||
          code.length > 512
        ) {
          res.writeHead(400).end();
          return;
        }
        res
          .writeHead(200, {
            'Content-Type': 'text/plain',
            'Cache-Control': 'no-store',
            Connection: 'close',
          })
          .end('Return to irDashies to finish staging sign-in.');
        done();
        resolve({ auth_code: code, code_verifier: verifier });
      });
      const done = () => {
        clearTimeout(timer);
        server.close();
      };
      const fail = () => {
        done();
        reject(Error('Staging login unavailable'));
      };
      const timer = setTimeout(fail, 120000);
      server.once('error', fail);
      server.listen(
        54839,
        '127.0.0.1',
        () => void open(target.href).catch(fail)
      );
    }
  );
}
