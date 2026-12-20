// Where the read relay is, under the web's own paths: /relay/api/devices asks
// labd for /api/devices (lib/labd/relay.ts). Its own module, so that what
// reads it (proxy.ts) takes nothing else of the relay's.
export const relayPrefix = "/relay";
