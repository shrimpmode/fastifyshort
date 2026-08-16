import { UAParser } from "ua-parser-js";
import geoip from "geoip-lite";

export type ClickEnrichment = {
  device: string | null;
  browser: string | null;
  os: string | null;
  country: string | null;
  city: string | null;
};

export function enrichClick(userAgent: string | undefined, ip: string): ClickEnrichment {
  const parsed = UAParser(userAgent ?? "");
  const geo = geoip.lookup(ip);

  return {
    device: parsed.device.type ?? "desktop",
    browser: parsed.browser.name ?? null,
    os: parsed.os.name ?? null,
    country: geo?.country ?? null,
    city: geo?.city ?? null,
  };
}
