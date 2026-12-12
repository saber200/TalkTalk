import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, "..", "..", "data");
const SAFEGUARD_FILE = path.join(DATA_DIR, "claude_safeguard.json");
const IS_WIN = process.platform === "win32";

// Strictly blocked regions by Anthropic where subscription traffic gets instant-flagged/banned
export const BLOCKED_COUNTRIES = new Set([
  "CN",
  "HK",
  "MO",
  "RU",
  "BY",
  "KP",
  "IR",
  "SY",
  "CU",
]);

const DATACENTER_KEYWORDS = [
  "xtom",
  "dmit",
  "misaka",
  "amazon",
  "aws",
  "google",
  "microsoft",
  "azure",
  "digitalocean",
  "hetzner",
  "linode",
  "akamai",
  "vultr",
  "choopa",
  "constant company",
  "alibaba",
  "aliyun",
  "tencent",
  "oracle",
  "ovh",
  "contabo",
  "bandwagon",
  "bwh",
  "it7",
  "frantech",
  "buyvm",
  "cloudflare",
  "datacamp",
  "cdn77",
  "m247",
  "zenlayer",
  "leaseweb",
  "cogent",
  "psychz",
  "multacom",
  "racknerd",
  "colocrossing",
  "sharktech",
  "hostinger",
  "kamatera",
  "upcloud",
  "scaleway",
  "equinix",
  "hurricane electric",
  "gcore",
  "tzulo",
  "hostroyale",
  "xneelo",
  "kamatera",
  "clouvider",
  "ionos",
  "aruba",
  "hivelocity",
  "melbicom",
  "edgeuno",
  "teraswitch",
];

function classifyAsnRisk(org, hostingFlag = false) {
  const clean = String(org || "").trim();
  const lower = clean.toLowerCase();
  const keywordHit = lower ? DATACENTER_KEYWORDS.some((kw) => lower.includes(kw)) : false;
  return {
    isDatacenter: Boolean(hostingFlag || keywordHit),
    asnLabel: clean || "未知网络运营商",
  };
}

export function maskProxyUrl(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  try {
    const u = new URL(s);
    if (u.password || u.username) {
      const userPreview = u.username ? `${u.username.slice(0, 2)}***` : "***";
      return `${u.protocol}//${userPreview}:***@${u.host}`;
    }
    return `${u.protocol}//${u.host}`;
  } catch {
    return s.replace(/\/\/([^:@/]+):([^@/]+)@/, "//***:***@");
  }
}

export function normalizeProxyInput(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (/^(https?|socks5h?|socks4a?):\/\//i.test(s)) return s;
  if (/^[a-zA-Z0-9._-]+:\d{2,5}$/.test(s)) return `http://${s}`;
  return s;
}

export function loadSafeguardState() {
  const defaults = {
    dedicatedProxy: "",
    lockedCountry: "",
    lockedIp: "",
    lockedOrg: "",
    lockedAt: 0,
    lastAudit: null,
  };
  try {
    if (fs.existsSync(SAFEGUARD_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(SAFEGUARD_FILE, "utf8"));
      if (parsed && typeof parsed === "object") {
        return { ...defaults, ...parsed };
      }
    }
  } catch {}
  return defaults;
}

export function saveSafeguardState(nextState) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${SAFEGUARD_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(nextState, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, SAFEGUARD_FILE);
}

export async function probeLocalProxyPorts() {
  const commonPorts = [7897, 7890, 10808, 10809, 1087, 6152];
  for (const port of commonPorts) {
    const open = await new Promise((resolve) => {
      const sock = new net.Socket();
      let settled = false;
      const done = (ok) => {
        if (settled) return;
        settled = true;
        try {
          sock.destroy();
        } catch {}
        resolve(ok);
      };
      sock.setTimeout(220);
      sock.once("connect", () => done(true));
      sock.once("timeout", () => done(false));
      sock.once("error", () => done(false));
      sock.connect(port, "127.0.0.1");
    });
    if (open) return `http://127.0.0.1:${port}`;
  }
  return "";
}

export function resolveEffectiveClaudeProxy(state) {
  const dedicated = normalizeProxyInput(state?.dedicatedProxy || "");
  if (dedicated) {
    return { proxyUrl: dedicated, source: "dedicated" };
  }
  const envProxy = normalizeProxyInput(
    process.env.CLAUDE_SAFE_PROXY ||
      process.env.HTTPS_PROXY ||
      process.env.https_proxy ||
      process.env.HTTP_PROXY ||
      process.env.http_proxy ||
      process.env.ALL_PROXY ||
      process.env.all_proxy ||
      ""
  );
  if (envProxy) {
    return { proxyUrl: envProxy, source: "env" };
  }
  return { proxyUrl: "", source: "direct" };
}

/**
 * Builds a sanitized environment for the official Claude Code binary:
 * - Strips third-party reverse-proxy env vars (`ANTHROPIC_BASE_URL`, etc.) so subscription OAuth never mixes with rogue relays
 * - Injects the locked/dedicated proxy into HTTPS_PROXY / HTTP_PROXY / ALL_PROXY
 */
export function buildSanitizedClaudeEnv(baseEnv = {}, state = null) {
  const st = state || loadSafeguardState();
  const env = { ...baseEnv };

  // Gate 4: Strip rogue third-party relay / API override vars that cause OAuth fingerprint bans
  const DANGEROUS_VARS = [
    "ANTHROPIC_BASE_URL",
    "ANTHROPIC_AUTH_TOKEN",
    "ANTHROPIC_CUSTOM_HEADERS",
    "CLAUDE_CODE_USE_BEDROCK",
    "CLAUDE_CODE_USE_VERTEX",
  ];
  const strippedVars = [];
  for (const key of DANGEROUS_VARS) {
    if (env[key]) {
      strippedVars.push(key);
      delete env[key];
    }
  }

  const { proxyUrl } = resolveEffectiveClaudeProxy(st);
  if (proxyUrl) {
    env.HTTPS_PROXY = proxyUrl;
    env.https_proxy = proxyUrl;
    env.HTTP_PROXY = proxyUrl;
    env.http_proxy = proxyUrl;
    env.ALL_PROXY = proxyUrl;
    env.all_proxy = proxyUrl;
    env.NO_PROXY = "127.0.0.1,localhost";
    env.no_proxy = "127.0.0.1,localhost";
  }

  return { env, proxyUrl, strippedVars };
}

function runCurlText(url, proxyUrl = "", timeoutSec = 5) {
  const curlBin = IS_WIN ? "curl.exe" : "curl";
  const args = ["-s", "-L", "-m", String(timeoutSec)];
  if (proxyUrl) {
    args.push("-x", proxyUrl);
  }
  args.push(url);

  return new Promise((resolve) => {
    const child = spawn(curlBin, args, {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      shell: false,
    });
    let out = "";
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {}
    }, (timeoutSec + 2) * 1000);
    child.stdout.on("data", (d) => (out += d.toString("utf8")));
    child.on("error", () => {
      clearTimeout(timer);
      resolve("");
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve(code === 0 ? out.trim() : "");
    });
  });
}

function parseCfTrace(raw) {
  if (!raw) return null;
  const ipMatch = raw.match(/^ip=(.+)$/m);
  const locMatch = raw.match(/^loc=(.+)$/m);
  if (!ipMatch || !locMatch) return null;
  return {
    ip: ipMatch[1].trim(),
    country: locMatch[1].trim().toUpperCase(),
  };
}

async function lookupIpMetadata(ip) {
  if (!ip) return { city: "", org: "", hosting: false };
  const raw = await runCurlText(
    `http://ip-api.com/json/${encodeURIComponent(ip)}?fields=status,countryCode,city,isp,org,as,hosting`,
    "",
    4
  );
  if (raw) {
    try {
      const j = JSON.parse(raw);
      if (j && j.status === "success") {
        const asText = String(j.as || "").trim();
        const orgText = String(j.org || j.isp || "").trim();
        const combined = asText || orgText;
        return {
          city: String(j.city || "").trim(),
          org: combined,
          hosting: Boolean(j.hosting),
        };
      }
    } catch {}
  }
  return { city: "", org: "", hosting: false };
}

/**
 * Probes BOTH `claude.ai` (OAuth login) AND `api.anthropic.com` (CLI API) at Cloudflare CDN edge
 * (`/cdn-cgi/trace` never hits Anthropic origin and carries ZERO credentials),
 * catching rule-mode split routing, direct CN/HK leaks, cross-country jumps, and datacenter ASNs.
 */
export async function probeClaudeEgress(customState = null) {
  const st = customState || loadSafeguardState();
  const { proxyUrl, source } = resolveEffectiveClaudeProxy(st);

  const [webTraceRaw, apiTraceRaw, detectedLocalProxy] = await Promise.all([
    runCurlText("https://claude.ai/cdn-cgi/trace", proxyUrl, 5),
    runCurlText("https://api.anthropic.com/cdn-cgi/trace", proxyUrl, 5),
    !proxyUrl ? probeLocalProxyPorts() : Promise.resolve(""),
  ]);

  const webTrace = parseCfTrace(webTraceRaw);
  const apiTrace = parseCfTrace(apiTraceRaw);

  // If neither reached Cloudflare edge, check if local direct network is CN
  if (!webTrace || !apiTrace) {
    const directTrace = parseCfTrace(
      await runCurlText("https://www.cloudflare.com/cdn-cgi/trace", proxyUrl, 4)
    );
    const directHint =
      !proxyUrl && detectedLocalProxy
        ? `（命令行不会自动走浏览器 PAC，检测到本机代理 ${detectedLocalProxy}，点击下方「一键绑定本机代理」或填入静态住宅代理即可）`
        : "";
    return {
      ok: false,
      allowed: false,
      level: "red",
      reasonCode: directTrace?.country === "CN" ? "DIRECT_CN_LEAK_BLOCKED" : "PROBE_UNREACHABLE",
      ip: directTrace?.ip || "",
      country: directTrace?.country || "",
      city: "",
      org: "",
      isDatacenter: false,
      proxySource: source,
      proxyPreview: maskProxyUrl(proxyUrl),
      detectedLocalProxy,
      lockedCountry: st.lockedCountry || "",
      lockedIp: st.lockedIp || "",
      summary:
        directTrace?.country === "CN"
          ? `已熔断救号！检测到命令行直连暴露国内出口 [CN · ${directTrace.ip}]，已 0 凭据拦截${directHint}`
          : proxyUrl
            ? `代理 [${maskProxyUrl(proxyUrl)}] 无法连通 claude.ai / api.anthropic.com，已安全熔断拦截`
            : `未配置代理且无法连通 Claude 服务${directHint}，已安全熔断拦截`,
      checkedAt: Date.now(),
    };
  }

  // Gate 1A: Split-routing mismatch between claude.ai and api.anthropic.com
  if (webTrace.country !== apiTrace.country) {
    return {
      ok: true,
      allowed: false,
      level: "red",
      reasonCode: "SPLIT_ROUTING_MISMATCH",
      ip: apiTrace.ip,
      country: `${webTrace.country}/${apiTrace.country}`,
      city: "",
      org: "",
      isDatacenter: false,
      proxySource: source,
      proxyPreview: maskProxyUrl(proxyUrl),
      detectedLocalProxy,
      lockedCountry: st.lockedCountry || "",
      lockedIp: st.lockedIp || "",
      summary: `已熔断救号！分流规则分裂：登录域名 claude.ai 走 [${webTrace.country}]，接口域名 api.anthropic.com 走 [${apiTrace.country}]，双出口不一致必触发风控！请统一代理规则。`,
      checkedAt: Date.now(),
    };
  }

  const ip = apiTrace.ip;
  const country = apiTrace.country;

  // Gate 1B: Blocked Region Kill-Switch (CN / HK / MO / RU etc.)
  if (BLOCKED_COUNTRIES.has(country)) {
    return {
      ok: true,
      allowed: false,
      level: "red",
      reasonCode: "BLOCKED_REGION",
      ip,
      country,
      city: "",
      org: "",
      isDatacenter: false,
      proxySource: source,
      proxyPreview: maskProxyUrl(proxyUrl),
      detectedLocalProxy,
      lockedCountry: st.lockedCountry || "",
      lockedIp: st.lockedIp || "",
      summary: `已熔断救号！当前代理出口位于 Anthropic 封禁区 [${country} · ${ip}]（如香港/大陆直连），已拦截启动，请切换至美/日/新等合规节点或绑定静态住宅代理！`,
      checkedAt: Date.now(),
    };
  }

  const meta = await lookupIpMetadata(ip);
  const { isDatacenter, asnLabel } = classifyAsnRisk(meta.org, meta.hosting);

  // Gate 2: Impossible Travel / Cross-Country Jump Lock
  if (st.lockedCountry && st.lockedCountry !== country) {
    return {
      ok: true,
      allowed: false,
      level: "orange",
      reasonCode: "REGION_MISMATCH",
      ip,
      country,
      city: meta.city,
      org: asnLabel,
      isDatacenter,
      proxySource: source,
      proxyPreview: maskProxyUrl(proxyUrl),
      detectedLocalProxy,
      lockedCountry: st.lockedCountry,
      lockedIp: st.lockedIp || "",
      summary: `已拦截跨国跳 IP！该设备已锁定 [${st.lockedCountry}${st.lockedIp ? ` · ${st.lockedIp}` : ""}]，当前节点突变为 [${country} · ${ip}]。请切回 [${st.lockedCountry}] 节点，或点「重置地区锁」。`,
      checkedAt: Date.now(),
    };
  }

  // Gate 3: ASN Datacenter vs Residential ISP Risk Classification
  const level = isDatacenter ? "yellow" : "green";
  const locText = `${country}${meta.city ? ` · ${meta.city}` : ""} · ${ip}`;
  const summary = isDatacenter
    ? `合规出口 [${locText}] · ${asnLabel}（机房/VPS 代理 IP，可正常使用；若长期养 Pro/Max 主号建议绑定静态住宅 ISP 代理）`
    : `纯净出口 [${locText}] · ${asnLabel}（原生 ISP / 住宅宽带，低风控安全放行）`;

  return {
    ok: true,
    allowed: true,
    level,
    reasonCode: isDatacenter ? "ALLOWED_DATACENTER_WARN" : "ALLOWED_CLEAN_ISP",
    ip,
    country,
    city: meta.city,
    org: asnLabel,
    isDatacenter,
    proxySource: source,
    proxyPreview: maskProxyUrl(proxyUrl),
    detectedLocalProxy,
    lockedCountry: st.lockedCountry || country,
    lockedIp: st.lockedIp || ip,
    summary,
    checkedAt: Date.now(),
  };
}

export async function enforceClaudePreFlight() {
  const st = loadSafeguardState();
  const audit = await probeClaudeEgress(st);
  st.lastAudit = audit;

  if (audit.allowed && audit.country) {
    if (!st.lockedCountry) {
      st.lockedCountry = audit.country;
      st.lockedIp = audit.ip;
      st.lockedOrg = audit.org || "";
      st.lockedAt = Date.now();
      audit.lockedCountry = st.lockedCountry;
      audit.lockedIp = st.lockedIp;
    } else if (st.lockedCountry === audit.country && audit.ip) {
      st.lockedIp = audit.ip;
      st.lockedOrg = audit.org || st.lockedOrg;
    }
  }
  saveSafeguardState(st);
  return { allowed: audit.allowed, audit, state: st };
}

export async function updateClaudeSafeguardConfig({ dedicatedProxy, resetRegionLock } = {}) {
  const st = loadSafeguardState();
  if (typeof dedicatedProxy === "string") {
    const trimmed = dedicatedProxy.trim();
    st.dedicatedProxy = trimmed === "__CLEAR__" ? "" : normalizeProxyInput(trimmed);
  }
  if (resetRegionLock) {
    st.lockedCountry = "";
    st.lockedIp = "";
    st.lockedOrg = "";
    st.lockedAt = 0;
  }
  const audit = await probeClaudeEgress(st);
  st.lastAudit = audit;
  saveSafeguardState(st);
  return { state: publicSafeguardView(st), audit };
}

export function publicSafeguardView(state = null) {
  const st = state || loadSafeguardState();
  return {
    hasDedicatedProxy: Boolean(st.dedicatedProxy),
    dedicatedProxyPreview: maskProxyUrl(st.dedicatedProxy),
    lockedCountry: st.lockedCountry || "",
    lockedIp: st.lockedIp || "",
    lockedOrg: st.lockedOrg || "",
    lockedAt: st.lockedAt || 0,
    lastAudit: st.lastAudit || null,
  };
}
