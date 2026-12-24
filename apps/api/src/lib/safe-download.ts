import { lookup as dnsLookup } from "node:dns";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";

/**
 * Downloads a file from a link a user typed. Only public https addresses are allowed, checked at the moment
 * of connecting (and again after each redirect), so a link can't be used to reach our private network.
 */
const blocked = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) blocked.addSubnet(net, bits, "ipv4");

export function isPublicAddress(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) return !blocked.check(ip, "ipv4");
  // Global unicast only (2000::/3), minus ranges that wrap an IPv4 address.
  if (kind === 6) return /^[23][0-9a-f]{3}:/i.test(ip) && !/^(2002:|2001:0{0,4}:)/i.test(ip);
  return false;
}

const publicLookup: LookupFunction = (host, options, cb) => {
  dnsLookup(host, { ...options, all: true }, (err, found) => {
    if (err) return cb(err, "", 0);
    const list = found as unknown as { address: string; family: number }[];
    if (!list.length || !list.every((a) => isPublicAddress(a.address))) return cb(new Error("That link isn't a public web address"), "", 0);
    if (options.all) return (cb as unknown as (e: null, a: typeof list) => void)(null, list);
    cb(null, list[0]!.address, list[0]!.family);
  });
};

export interface Download { status: number; contentType?: string; body: Buffer }

export async function safeDownload(link: string, opts: { maxBytes: number; timeoutMs?: number; redirects?: number }): Promise<Download> {
  const url = new URL(link);
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (url.protocol !== "https:") throw new Error("Media links must start with https://");
  if (isIP(host) && !isPublicAddress(host)) throw new Error("That link isn't a public web address");
  const result = await new Promise<Download | { redirect: string }>((resolve, reject) => {
    const req = httpsRequest(url, { lookup: publicLookup, signal: AbortSignal.timeout(opts.timeoutMs ?? 120_000) }, (res) => {
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400 && res.headers.location) {
        res.resume();
        try { return resolve({ redirect: new URL(res.headers.location, url).toString() }); } catch (e) { return reject(e as Error); }
      }
      const chunks: Buffer[] = [];
      let size = 0;
      res.on("data", (c: Buffer) => {
        size += c.length;
        if (size > opts.maxBytes) return res.destroy(new Error("That file is too large"));
        chunks.push(c);
      });
      res.on("end", () => resolve({ status, contentType: res.headers["content-type"], body: Buffer.concat(chunks) }));
      res.on("error", reject);
    });
    req.on("error", reject);
    req.end();
  });
  if (!("redirect" in result)) return result;
  const left = opts.redirects ?? 3;
  if (left <= 0) throw new Error("That link redirects too many times");
  return safeDownload(result.redirect, { ...opts, redirects: left - 1 });
}
