import { mainnet, avalanche, base, arc as arcBase } from 'viem/chains';
import { defineChain, http, type Transport } from 'viem';
import { CHAINS } from './chains';

/** Arc (chain 5042) ships without default RPCs in viem; use the bundled public endpoints. */
const arc = defineChain({
  ...arcBase,
  rpcUrls: { default: { http: [...CHAINS[5042].rpcs] } },
  blockExplorers: { default: { name: 'Arc Explorer', url: CHAINS[5042].explorer } },
  // canonical Multicall3 is deployed on Arc (verified on-chain) but missing from viem's chain definition
  contracts: { ...arcBase.contracts, multicall3: { address: '0xcA11bde05977b3631167028862bE2a173976CA11' } }
});

export const historyChains = [mainnet, avalanche, base, arc] as const;

export const temporaryHttpStatus = (status: number) => [408, 429, 500, 502, 503, 504].includes(status);

// A gateway may return an HTTP status page, text or a JSON message. Only the
// gateway's own message can authorize a retry. Never search inside a revert.
const simulationMethod = 'eth_simulateV1';
const retryInstruction =
  /(?:[.,;:-] ?| )(?:please )?(?:retry|try again)(?: later|(?:[- ](?:after|in))?:? \d+(?:\.\d+)?(?: ?(?:ms|milliseconds?|s|seconds?|minutes?))?)$/;

function gatewayMessage(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const message = value
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/^(?:http )?(?:408|429|500|502|503|504) *[:-]? */, '')
    .replace(/[.!]$/, '')
    .replace(retryInstruction, '');
  return /^(?:too many requests|rate limit(?:ed| exceeded)?|service (?:temporarily )?unavailable|bad gateway|gateway time[ -]?out|request time[ -]?out|internal server error|no healthy upstream|offline)$/.test(
    message
  );
}

// Accept complete, simple error documents only. Keep the tags until their
// boundaries and every text segment have been verified, including the footer.
function proxyPage(value: unknown, status: number): boolean {
  if (!temporaryHttpStatus(status) || typeof value !== 'string') return false;
  const html = value
    .trim()
    .replace(/^<!doctype\s+html\s*>\s*/i, '')
    .replace(/<!-- a padding to disable MSIE and Chrome friendly error page -->/gi, '')
    .trim();
  if (!/^<html>/i.test(html) || !/<\/html>$/i.test(html)) return false;
  const stack: string[] = [];
  let heading = false,
    closed = false;
  for (const part of html.split(/(<[^<>]*>)/)) {
    const token = part.trim();
    if (!token) continue;
    if (closed) return false;
    if (/^<(?:hr|br)\s*\/?>$/i.test(token)) continue;
    const tag = /^<(\/?)(html|head|body|title|h1|center|p)>$/i.exec(token);
    if (tag) {
      const name = tag[2].toLowerCase();
      if (tag[1]) {
        if (stack.pop() !== name) return false;
        if (name === 'html') closed = true;
      } else {
        if (name === 'html' && stack.length) return false;
        stack.push(name);
      }
      continue;
    }
    if (stack.at(-1) === 'title' || stack.at(-1) === 'h1') {
      if (!token.startsWith(String(status) + ' ') || !gatewayMessage(token)) return false;
      heading = true;
      continue;
    }
    if (status === 503 && token === 'No server is available to handle this request.') continue;
    if (!/^(?:nginx|openresty|envoy)(?:\/\d+(?:\.\d+){1,3})?(?: \((?:Ubuntu|Debian|Alpine|CentOS|Fedora)\))?$/i.test(token)) return false;
  }
  return closed && heading && stack.length === 0;
}

type Fields = Record<string, unknown>;

function isDelay(key: string, value: unknown) {
  return (
    /^retry[-_]?after(?:ms)?$/i.test(key) &&
    (typeof value === 'number' || typeof value === 'string') &&
    /^\d+(?:\.\d+)?$/.test(String(value)) &&
    Number.isFinite(Number(value))
  );
}

function retryMetadata(key: string, value: unknown): boolean {
  if (key !== 'data') return isDelay(key, value);
  if (value == null) return true;
  if (typeof value !== 'object' || Array.isArray(value)) return false;
  const fields = Object.entries(value);
  return fields.length > 0 && fields.every(([k, v]) => isDelay(k, v));
}

function gatewayObject(reply: Fields, status: number): boolean {
  const messages = Object.entries(reply).filter(([key]) => key === 'error' || key === 'message');
  if (!messages.length || !messages.every(([, v]) => gatewayMessage(v))) return false;
  return Object.entries(reply).every(
    ([k, v]) =>
      k === 'error' ||
      k === 'message' ||
      retryMetadata(k, v) ||
      (['code', 'status', 'statusCode'].includes(k) && temporaryHttpStatus(status) && (v === status || v === String(status)))
  );
}

function methodOnly(data: unknown) {
  return (
    data == null ||
    (typeof data === 'object' &&
      !Array.isArray(data) &&
      Object.keys(data).length === 1 &&
      'method' in data &&
      data.method === simulationMethod)
  );
}

// Unsupported on every node is the only case that permits a provisional
// estimate. Require a positive description of that exact capability.
function unsupportedMessage(message: string) {
  const normalized = message
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/ ?\/ ?/g, '/')
    .replace(/[.!]$/, '')
    .replace(/['"`]?eth_simulatev1['"`]?/g, '<method>')
    .replace(/^(?:the )?(?:requested )?(?:json-rpc |rpc )?/, '')
    .replace(/ (?:by|on) (?:this|the) (?:ethereum )?(?:provider|endpoint|node|server)$/, '');
  const subject = '(?:method(?: <method>)?|<method>)';
  const absence =
    '(?:not (?:found|supported|available|implemented|enabled)|unsupported|unavailable|disabled|does not exist(?:/is not available)?)';
  return new RegExp('^(?:' + subject + ' (?:is |was )?' + absence + '|' + absence + '(?: method)?)(?::? <method>)?$').test(normalized);
}

// Only a rate limit or an unsupported method can move a sequence to a different provider.
// Keep contract failures and extra execution data out of both paths.
export function simulationFailure(code: number) {
  if (code === 429) return 'outage';
  if ([-32601, -32004, 4200].includes(code)) return 'unsupported';
  return 'stop';
}

function consistentFailure(value: unknown): value is { code: number; message: string } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const failure = value as Fields;
  if (typeof failure.code !== 'number' || !Number.isInteger(failure.code) || typeof failure.message !== 'string') return false;
  const kind = simulationFailure(failure.code);
  if (kind === 'stop') return true;
  if (kind === 'outage') {
    return (
      gatewayMessage(failure.message) &&
      Object.entries(failure).every(([key, value]) => key === 'code' || key === 'message' || retryMetadata(key, value))
    );
  }
  return (
    Object.keys(failure).every((k) => ['code', 'message', 'data'].includes(k)) &&
    methodOnly(failure.data) &&
    unsupportedMessage(failure.message)
  );
}

// This transport sends one eth_simulateV1 request at a time. Inspect the entire
// reply before viem can discard a conflicting result or an HTTP status.
const simulationFetch: typeof fetch = async (input, init) => {
  const response = await fetch(input, init);
  const body = (await response.clone().text()).trim();
  const transient = temporaryHttpStatus(response.status);
  const unavailable = () => new Response(null, { status: transient ? response.status : 503 });
  if (!body && transient) return unavailable();

  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    // Proxies sometimes label plain text as JSON.
    value = body;
  }
  if (gatewayMessage(value) || proxyPage(value, response.status)) return unavailable();
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid simulation response');

  const reply = value as Record<string, unknown>;
  const result = 'result' in reply;
  const error = 'error' in reply;
  if (result && error) throw Error('Conflicting simulation response');
  if (gatewayObject(reply, response.status)) return unavailable();
  if (Object.keys(reply).some((k) => !['id', 'jsonrpc', 'result', 'error'].includes(k))) throw Error('Ambiguous simulation response');

  const request = JSON.parse(String(init?.body));
  if (reply.id != null && reply.id !== request.id) throw Error('Mismatched simulation response');
  if (result) {
    if (
      !response.ok ||
      reply.id !== request.id ||
      reply.jsonrpc !== '2.0' ||
      !Array.isArray(reply.result) ||
      reply.result.length !== request.params[0].blockStateCalls.length ||
      reply.result.some(
        (block, index) =>
          !block ||
          typeof block !== 'object' ||
          block.error != null ||
          !Array.isArray(block.calls) ||
          block.calls.length !== request.params[0].blockStateCalls[index].calls.length ||
          block.calls.some(
            (call: unknown) =>
              !call || typeof call !== 'object' || ('error' in call && call.error != null && (!('status' in call) || call.status !== '0x0'))
          )
      )
    )
      throw Error('Invalid simulation result');
    return response;
  }
  const failure = reply.error;
  if (!consistentFailure(failure)) throw Error('Invalid simulation error');
  // HTTP 429 allows another node to simulate, but cannot count as proof
  // that every node lacks the method. Keep explicit execution errors terminal.
  if (response.status === 429 && simulationFailure(failure.code) === 'unsupported') return unavailable();
  return response;
};

// viem exposes the JSON-RPC code on non-2xx single replies. A failed HTTP batch can
// lose that code and make a rejected simulation look like a temporary outage.
export function rpcTransport(url: string): Transport {
  const batch = http(url, { batch: true });
  const single = http(url, { batch: false, fetchFn: simulationFetch });
  return (options) => {
    const reads = batch(options);
    const simulation = single(options);
    return {
      ...reads,
      request: (args, settings) => (args.method === simulationMethod ? simulation.request(args, settings) : reads.request(args, settings))
    };
  };
}
