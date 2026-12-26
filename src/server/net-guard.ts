import dns from 'node:dns';
import { lookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { PermanentPublishError } from './providers/types';

/**
 * People can type addresses that this server then calls (webhooks, a Bluesky server). Without a check they could
 * point it at the hosting network: the database, cloud credentials, other apps on the same machine.
 */
const privateRanges = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) {
  privateRanges.addSubnet(net, bits, 'ipv4');
}
/** The only IPv6 space handed out to the public internet, minus the parts that wrap an IPv4 address. */
const publicIpv6 = new BlockList();
publicIpv6.addSubnet('2000::', 3, 'ipv6');
const wrappedIpv6 = new BlockList();
wrappedIpv6.addSubnet('2001::', 23, 'ipv6');
wrappedIpv6.addSubnet('2001:db8::', 32, 'ipv6');
wrappedIpv6.addSubnet('2002::', 16, 'ipv6');

export function isPublicAddress(address: string): boolean {
  const mapped = address.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i)?.[1];
  if (mapped) return isPublicAddress(mapped);
  if (isIP(address) === 4) return !privateRanges.check(address, 'ipv4');
  return isIP(address) === 6 && publicIpv6.check(address, 'ipv6') && !wrappedIpv6.check(address, 'ipv6');
}

/** For self-hosters whose webhook receiver or Bluesky server is on their own network. */
const privateAllowed = () => process.env.ALLOW_PRIVATE_NETWORK_URLS === 'true';

/** Not an account problem and not temporary, so publishing does not retry it. */
export class BlockedAddressError extends PermanentPublishError {}

const privateAddress = (host: string) =>
  new BlockedAddressError(
    `${host} is on a private network, which this app does not call. The person who runs the app can allow it with ALLOW_PRIVATE_NETWORK_URLS=true.`
  );

/**
 * Throws unless the address is on the public internet. Callers must also refuse redirects, and either insist on
 * https (a private machine has no certificate for the name, so a name that changes its address after this check
 * is still caught) or use postToPublicUrl.
 */
export async function assertPublicUrl(raw: string, options: { httpsOnly: boolean }): Promise<void> {
  if (privateAllowed()) return;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new BlockedAddressError('That is not a valid web address.');
  }
  if (url.protocol !== 'https:' && (options.httpsOnly || url.protocol !== 'http:')) {
    throw new BlockedAddressError('The address must start with https://.');
  }
  if (url.username || url.password) throw new BlockedAddressError('The address must not contain a user name or password.');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  let addresses: string[];
  if (isIP(host)) addresses = [host];
  else {
    try {
      addresses = (await lookup(host, { all: true })).map((a) => a.address);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'ENOTFOUND') throw new Error(`Could not look up ${host} (${code}).`);
      throw new BlockedAddressError(`${host} could not be found. Check the address.`);
    }
  }
  if (!addresses.length || !addresses.every(isPublicAddress)) {
    throw privateAddress(host);
  }
}

/** Checks the very address the connection is about to use, so a name cannot change between check and call. */
const publicLookup: LookupFunction = (host, options, done) =>
  dns.lookup(host, { ...options, all: true }, (err, found) => {
    if (err) return done(err, '');
    if (!found.length || (!privateAllowed() && !found.every((a) => isPublicAddress(a.address)))) return done(privateAddress(host), '');
    if (options.all) return done(null, found);
    done(null, found[0]!.address, found[0]!.family);
  });

/**
 * Calls an address someone typed in. The whole exchange has one time limit and only the start of the reply is
 * read: a receiver that never stops answering would otherwise hold the worker and fill its memory.
 */
export async function postToPublicUrl(
  raw: string,
  input: { headers: Record<string, string>; body: string; timeoutMs: number; maxReplyBytes: number }
): Promise<{ status: number; text: string }> {
  await assertPublicUrl(raw, { httpsOnly: false });
  const url = new URL(raw);
  const { request } = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = request(
      url,
      {
        method: 'POST',
        agent: false,
        lookup: publicLookup,
        headers: { ...input.headers, 'Content-Length': Buffer.byteLength(input.body) },
        signal: AbortSignal.timeout(input.timeoutMs),
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        const finish = () => {
          resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).subarray(0, input.maxReplyBytes).toString('utf8') });
          req.destroy();
        };
        res.on('data', (chunk: Buffer) => {
          chunks.push(chunk);
          size += chunk.byteLength;
          if (size >= input.maxReplyBytes) finish();
        });
        res.on('end', finish);
        res.on('error', reject);
      }
    );
    req.on('error', (err) => reject(err.name === 'AbortError' || err.name === 'TimeoutError' ? new Error('The receiver did not answer in time.') : err));
    req.end(input.body);
  });
}
