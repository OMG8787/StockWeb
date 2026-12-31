import https from "node:https";
import tls from "node:tls";

/**
 * 櫃買中心（www.tpex.org.tw）的 HTTPS 傳輸層（2026-12-31 從 tpex.ts 拆出）：憑證鏈補洞、截斷回應續傳、重試。
 * 上櫃（tpex.ts）與興櫃（emerging.ts）共用同一台主機與同一組問題，所以只有這一份；資料解析不放這裡。
 */

const TPEX_HEADERS = { "User-Agent": "Mozilla/5.0 (compatible; StockRadar/1.0)" };

/**
 * ROOT CAUSE, found live via a temporary diagnostic route deployed to
 * production (and confirmed by an independent research pass that connected
 * directly to Vercel/AWS's outbound IPs): `www.tpex.org.tw` is geo/CDN
 * split. Requests from Taiwan (this project's local dev machine included)
 * hit an origin that sends the full leaf+intermediate chain and just work.
 * Requests from outside Taiwan — which is what Vercel's serverless
 * functions are, regardless of which region is configured — get routed to
 * a Cloudflare-fronted endpoint that sends ONLY the leaf certificate,
 * omitting the intermediate ("TWCA SSL Certification Authority"). Node
 * already bundles the ultimate root ("TWCA CYBER Root CA") in its default
 * trust store, so the root was never actually the missing piece — earlier
 * attempts at this fix added various root certs and made no difference for
 * exactly that reason (the error `UNABLE_TO_VERIFY_LEAF_SIGNATURE` means a
 * missing intermediate; a missing root gives a different OpenSSL error,
 * `UNABLE_TO_GET_ISSUER_CERT_LOCALLY`). Verified fix: add the missing
 * intermediate itself to the trusted set — Node/OpenSSL is fine treating a
 * `ca`-supplied cert as a trust anchor even when it isn't a self-signed
 * root, since its own issuer (the root) is already trusted by default.
 *
 * This is NOT the response-truncation issue chased earlier in this same
 * build (that was real too, but separate — see fetchTpexFullBody below).
 *
 * Fix: a dedicated `https.Agent` for TPEx requests with this intermediate
 * added on top of Node's default trusted set (`tls.rootCertificates`) —
 * additive (nothing stops trusting anything it trusted before), not a
 * blanket `rejectUnauthorized: false`, so certificate validation stays
 * fully enforced, just now able to complete the one chain that was missing.
 */
export const TWCA_SSL_SUB_CA_PEM = `-----BEGIN CERTIFICATE-----
MIIG1DCCBLygAwIBAgIQQAE0sE8AAAAAAAAAA+MkrDANBgkqhkiG9w0BAQwFADBQ
MQswCQYDVQQGEwJUVzESMBAGA1UEChMJVEFJV0FOLUNBMRAwDgYDVQQLEwdSb290
IENBMRswGQYDVQQDExJUV0NBIENZQkVSIFJvb3QgQ0EwHhcNMjMwMjIzMDcyMjI0
WhcNMzMwMjIzMTU1OTU5WjBhMQswCQYDVQQGEwJUVzESMBAGA1UEChMJVEFJV0FO
LUNBMRMwEQYDVQQLEwpTU0wgU3ViLUNBMSkwJwYDVQQDEyBUV0NBIFNTTCBDZXJ0
aWZpY2F0aW9uIEF1dGhvcml0eTCCAiIwDQYJKoZIhvcNAQEBBQADggIPADCCAgoC
ggIBAMquxiSlMrxfOO29yqxCo/BIYBswnE7snZnuZDPcx8N9WhOdNGDsF024VjXK
nXoVaZBcv56eFsU+w9Mcq+uIVYzjVrBoe5u8ZLE0hPSkluH8URhcxtSQJ+gXcB0L
JHsseAeXVcgqoxTSJ6/n0xTCeXEnGwSRAzrqTvjS2gbd3TILxsfIHwRgwwPjBDgm
tjzbHHOFTJB3GCtH65T9A0viM2B/IW9Wz73jkz02AVMrZBHQ67IJ2W9CoIjd5mdG
eIV36U9NXl+wZa/D90pLRsFVbItKgLXgF71CQ92vS/biTx8fA6UUCU2ToNczP5Ur
A/mDXCBCLakwa1I3ylRkgFwluJw9DqiYh56MRgsEABa+ZPrm1Qb9njQZK4Y4V+ML
IvGM3xVoHIlvaSN29ubTueLpTeuAwN2VTiRzfOyCRKTcMBCtlMw1WCJNAMiNWDWS
BMnY9SlKv1oujmjS/ti0ptcipMymIoeWpVuQt3Mj8lYlKRpd6Zg8MbljMwQRSClK
6O6MSwpM3Xy5uJGh2cY5oYmKtxfyHSuKtKsk+daAPV1lpWYp9bNrbsLUPwmSY+zk
VgkZdiWBF//RP/72/esANONINy5hkWjkVd0NLjA5TAgk+DVVmnPtQIj1vBgtk8ak
Y9CczIbEgKBonkHWn+GX2ycR6jadg2P+xrBFg4MGjomkb2gtAgMBAAGjggGXMIIB
kzAfBgNVHSMEGDAWgBSdhWEUfMFib5do5E83QOGt4A1WNzAdBgNVHQ4EFgQU8ijU
+dQcfhprFoLl75Mpae3KFSAwDgYDVR0PAQH/BAQDAgEGMBMGA1UdJQQMMAoGCCsG
AQUFBwMBMEoGA1UdIARDMEEwNQYLKwYBBAGCvyUBARUwJjAkBggrBgEFBQcCARYY
aHR0cHM6Ly93d3cudHdjYS5jb20udHcvMAgGBmeBDAECAjBNBgNVHR8ERjBEMEKg
QKA+hjxodHRwOi8vUm9vdENBLnR3Y2EuY29tLnR3L1RXQ0FSQ0EvY3liZXJfcm9v
dF9yZXZva2VfMjAyMi5jcmwwEgYDVR0TAQH/BAgwBgEB/wIBADB9BggrBgEFBQcB
AQRxMG8wQwYIKwYBBQUHMAKGN2h0dHA6Ly9zc2xzZXJ2ZXIudHdjYS5jb20udHcv
Y2FjZXJ0L2N5YmVyX3Jvb3RfMjAyMi5jcnQwKAYIKwYBBQUHMAGGHGh0dHA6Ly9y
b290b2NzcC50d2NhLmNvbS50dy8wDQYJKoZIhvcNAQEMBQADggIBAIFF/6Gnvu8L
3xQDIampB8QVgoKS2bcjte0uJBbCrQHpzcGTuVTkZaiA86LwVz6SAU7TVgVYRXmt
x8l29WzfKI6wOAzmvlGZxSYAdN0I6YBkJK1nmDs0+TSw5lCzb+UOpajNOaMdJ5SN
YTN87yRwl82AFrwUmSLaMV4tN7W49N0SsELWs/d4uNHSMM0mBjd0hLDIWJFwOkuD
yOWahnCVfPlCwSVWpUntOGgOHOA02IUE+JNX+spIV1SwAMYaEVyHe316YUgiGA5y
k3liTa3vuv06eE1J2yiWrs9booW2VTHD+amzucFFNN1KvSLjSbYxG1t/FclHEN/y
6hGM3bkjRC31A0jzpv93D3MUQTdJascicPa0H4i8hviRriyetaC6HC4q8FQUTo2A
cEpxicNGgyHhDV+YdbnS6GZL+f3bsmMM8ZFYZ77mDTS9mRO1VnIwkjiN4vpzh67a
KTpoD9TQzZcGQiJy6Pi+PCSFiqjK7UD/63L/Pt0hpoNKvZLrz4ngrlpyzpx8KjeS
A5cjKcc6vlHm0Kk07k5djhJsaqQELso5r+UXi9qC+nwqPuR/w5kJZv4fz0ND4UhY
5y3qd+iCikkF3WzOzey7jUH9URKb3iZnRAHZvmyLK57UI0FwP+5xZEByvwXDtxbe
914Hj3cSUrmKT3g/ZlOQQ1THeu48MA79
-----END CERTIFICATE-----`;

// Built once per process (not per request): building the trusted-CA list
// and Agent is pure/cheap but there's no reason to redo it every call.
// NOTE: this cert is valid to 2033-02-23 (checked via `openssl x509 -noout
// -dates`) — this hardcoded workaround will need refreshing (repeat
// `openssl s_client -showcerts -connect www.tpex.org.tw:443` from a
// non-Taiwan vantage point and update the PEM block above) once it
// approaches expiry, since Node will go back to failing the same
// chain-verification error once this cert is no longer valid rather than
// merely "missing".
const tpexHttpsAgent = new https.Agent({
  ca: [...tls.rootCertificates, TWCA_SSL_SUB_CA_PEM],
  keepAlive: true,
});

interface RawResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
}

/** Node `https` request (not the global `fetch`) specifically so the custom
 *  `tpexHttpsAgent` above (carrying the extra trusted root CA) applies —
 *  the global `fetch`/undici stack doesn't offer a simple per-call `ca`
 *  override, and every TPEx URL in this module is on the same host, so one
 *  shared low-level helper covers all of them. */
function tpexHttpsGet(url: string, headers: Record<string, string>, timeoutMs: number): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { agent: tpexHttpsAgent, headers, timeout: timeoutMs }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error(`TPEx request timed out after ${timeoutMs}ms`)));
    req.on("error", reject);
  });
}

// Whole-fetch-from-scratch retries, ON TOP OF fetchTpexFullBody's own
// byte-level resume logic below — belt-and-braces for the rare case where
// even a generous resume budget doesn't land a parseable body (e.g. the
// resume itself keeps hitting resets, or the server serves genuinely
// inconsistent content across attempts so byte-offsets stop lining up).
// Confirmed live this matters: the ~1MB company listing fetch failed
// outright at least once even with a 25-resume-attempt budget, and that
// single failure was enough to get cached as "TPEx has 0 companies" for a
// full 24h (see getTwUniverse's asymmetric-TTL comment). Every endpoint
// this module fetches is called at most a few times per cache TTL (minutes
// to a day), so 2 extra full retries costs nothing that matters.
const TPEX_JSON_RETRIES = 2;

/** Exported for ./emerging.ts, which fetches 興櫃 datasets from the same
 *  `www.tpex.org.tw` openapi host and therefore needs the identical TLS +
 *  truncation handling (see the scope-boundary note at the top of this file). */
export async function fetchTpexJson<T>(url: string, timeoutMs = 8000): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= TPEX_JSON_RETRIES; attempt++) {
    try {
      const text = await fetchTpexFullBody(url, timeoutMs);
      return JSON.parse(text) as T;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

/**
 * Separately from the TLS root-cause above, TPEx's large whole-market
 * payloads were also observed (from the local dev machine, pre-dating the
 * TLS diagnosis — see git history) to sometimes arrive short of their own
 * `Content-Length`, cutting off roughly every ~200KB on average. Kept as
 * defense-in-depth even though the TLS fix above was the main production
 * blocker for the quotes endpoint: resumes any shortfall with a
 * `Range: bytes=<received>-` request for exactly the missing tail (pinned
 * to the same file version via `If-Range`/ETag), rather than either
 * trusting a short body or blindly re-downloading everything.
 *
 * Budget sized for the LARGEST payload this module fetches (the ~1MB
 * company listing, mopsfin_t187ap03_O — roughly 3x the ~350KB quotes
 * snapshot): at a ~200KB-per-successful-segment rate, completing 1MB can
 * genuinely take on the order of 5+ resume hops even when nothing is
 * actually failing outright, so a budget sized for the smaller endpoint
 * (6 was enough for quotes, confirmed live) left too little margin for the
 * company listing specifically — confirmed live as the reason the merged TW
 * universe was still TWSE-only after the TLS fix landed (the quotes
 * endpoint completed fine within budget; the larger company listing did
 * not, so fetchTpexListedCompanies() kept throwing and getTwUniverse()'s
 * merge fell back to TWSE-only via its per-exchange catch). Each attempt is
 * fast (sub-second, confirmed via timing logs) so a larger budget doesn't
 * meaningfully change the happy-path latency, only the worst case.
 */
const TPEX_MAX_RESUME_ATTEMPTS = 25;
// Separate from the resume-attempt budget above: this covers the INITIAL
// request failing outright (connection reset, TLS hiccup, timeout) before
// any bytes — and therefore before any Content-Length — are even known, a
// gap the resume loop alone can't cover since it only starts once there's
// something to resume from. Confirmed live that this does happen (an
// ECONNRESET on the very first connection attempt, independent of the TLS
// chain-verification issue this module also works around).
const TPEX_MAX_INITIAL_ATTEMPTS = 3;

async function fetchTpexFullBody(url: string, timeoutMs: number): Promise<string> {
  let first: RawResponse | undefined;
  let initialErr: unknown;
  for (let attempt = 0; attempt < TPEX_MAX_INITIAL_ATTEMPTS; attempt++) {
    try {
      first = await tpexHttpsGet(url, TPEX_HEADERS, timeoutMs);
      break;
    } catch (err) {
      initialErr = err;
    }
  }
  if (!first) throw initialErr ?? new Error(`TPEx request failed after ${TPEX_MAX_INITIAL_ATTEMPTS} attempts: ${url}`);

  const contentLength = first.headers["content-length"];
  const expected = parseInt(Array.isArray(contentLength) ? contentLength[0] : contentLength ?? "0", 10);
  const etagRaw = first.headers["etag"];
  const etag = Array.isArray(etagRaw) ? etagRaw[0] : etagRaw;
  let bytes = first.body;

  let attempts = 0;
  while (Number.isFinite(expected) && expected > 0 && bytes.length < expected && attempts < TPEX_MAX_RESUME_ATTEMPTS) {
    attempts++;
    try {
      const headers: Record<string, string> = { ...TPEX_HEADERS, Range: `bytes=${bytes.length}-` };
      if (etag) headers["If-Range"] = etag;
      const res = await tpexHttpsGet(url, headers, timeoutMs);
      if (res.status === 206 && res.body.length > 0) {
        bytes = Buffer.concat([bytes, res.body]);
      } else if (res.body.length > bytes.length) {
        // Server ignored Range and sent the whole file again (200) — only
        // worth keeping if it's actually more complete than what we have.
        bytes = res.body;
      }
    } catch {
      // This resume attempt failed outright; loop will try again (or give
      // up once TPEX_MAX_RESUME_ATTEMPTS is hit) rather than aborting on
      // the first hiccup.
    }
  }
  return bytes.toString("utf8");
}
